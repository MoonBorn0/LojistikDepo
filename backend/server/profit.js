const { calculateProfit } = require('../profitCalc');
const { sendProblem } = require('../enterpriseRoutes');

function register(ctx) {
  const { app, prisma, authenticateToken, authorizeAdmin } = ctx;
  app.get('/api/reports/profit', authenticateToken, authorizeAdmin, async (req, res) => {
    const limits = { goodsPct: [60, 0, 100], driverHourly: [250, 0, 10000], kmWear: [4, 0, 10000], droneFlight: [15, 0, 10000] };
    const assumptions = {};
    for (const [key, [fallback, min, max]] of Object.entries(limits)) {
      const raw = req.query[key];
      const value = raw === undefined ? fallback : (raw === '' ? NaN : Number(raw));
      if (!Number.isFinite(value) || value < min || value > max) return sendProblem(res, 400, 'Geçersiz varsayım', `${key} ${min} ile ${max} arasında bir sayı olmalıdır.`, req);
      assumptions[key] = value;
    }
    try {
      const orders = await prisma.customerOrder.findMany({ where: { status: 'TESLIM_EDILDI' }, include: { customer: true } });
      const ids = orders.map(order => order.id);
      const legs = ids.length ? await prisma.delivery.findMany({
        where: { OR: [{ orderId: { in: ids } }, { isReturn: true }, { isLoading: true }] },
        include: { vehicle: { select: { type: true } }, warehouse: { select: { name: true } } }
      }) : [];
      const productIds = new Set();
      for (const order of orders) {
        try { for (const item of JSON.parse(order.itemsJson || '[]')) if (item?.productId != null) productIds.add(Number(item.productId)); } catch {}
      }
      const products = productIds.size ? await prisma.product.findMany({ where: { id: { in: [...productIds] } }, select: { id: true, unitPrice: true } }) : [];
      const { rows, skipped } = calculateProfit({ orders, legs, products, assumptions: { ...assumptions, vehicleSpeeds: ctx.VEHICLE_SPEED_KMH } });
      const round = value => (value == null ? null : Number(value.toFixed(2)));
      const countedRows = rows.filter(row => row.counted);
      const totals = { orders: countedRows.length, skipped, revenue: 0, goods: 0, fuel: 0, driver: 0, wear: 0, drone: 0, transport: 0, profit: 0, marginPct: null, lossCount: 0 };
      const customerMap = new Map();
      const channelMap = new Map();
      const responseOrders = rows.map(row => {
        const ownLegs = legs.filter(leg => leg.orderId === row.order.id && !leg.isReturn && !leg.isLoading);
        const types = ownLegs.map(leg => leg.vehicle?.type);
        const channel = ownLegs.some(leg => !leg.customerId && leg.vehicle?.type !== 'DRONE')
          ? 'aktarma'
          : types.includes('DRONE')
            ? 'drone'
            : types.includes('VAN')
              ? 'transit'
              : ownLegs.length
                ? 'kamyon'
                : null;
        if (row.counted) for (const key of ['revenue', 'goods', 'fuel', 'driver', 'wear', 'drone', 'transport', 'profit']) totals[key] += row[key];
        if (row.counted && row.profit < 0) totals.lossCount++;
        const name = row.order.customer?.name || '—';
        if (row.counted) {
          const customer = customerMap.get(name) || { name, orders: 0, revenue: 0, transport: 0, profit: 0 };
          customer.orders++; customer.revenue += row.revenue; customer.transport += row.transport; customer.profit += row.profit;
          customerMap.set(name, customer);
          const channelRow = channelMap.get(channel) || { channel, orders: 0, transport: 0, profit: 0 };
          channelRow.orders++; channelRow.transport += row.transport; channelRow.profit += row.profit;
          channelMap.set(channel, channelRow);
        }
        return { orderNumber: row.order.orderNumber, customerName: name, channel, warehouseName: ownLegs[0]?.warehouse?.name || null,
          km: row.counted ? round(row.km) : null, revenue: round(row.revenue), goods: round(row.goods), transport: row.counted ? round(row.transport) : null, profit: row.counted ? round(row.profit) : null,
          marginPct: !row.counted || row.revenue === 0 ? null : round(row.profit / row.revenue * 100), deliveredSimAt: row.order.deliveredSimAt };
      });
      Object.keys(totals).forEach(key => { if (typeof totals[key] === 'number' && key !== 'orders' && key !== 'skipped' && key !== 'lossCount') totals[key] = round(totals[key]); });
      totals.marginPct = totals.revenue === 0 ? null : round(totals.profit / totals.revenue * 100);
      const customers = [...customerMap.values()].map(row => ({ ...row, revenue: round(row.revenue), transport: round(row.transport), profit: round(row.profit), marginPct: row.revenue ? round(row.profit / row.revenue * 100) : null }));
      const channels = [...channelMap.values()].map(row => ({ channel: row.channel, orders: row.orders, avgTransport: round(row.transport / row.orders), profit: round(row.profit) }));
      res.json({ assumptions, totals, orders: responseOrders, customers, channels });
    } catch (error) { sendProblem(res, 500, 'Kârlılık raporu oluşturulamadı', error.message, req); }
  });
}

module.exports = { register };
