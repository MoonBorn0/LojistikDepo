// Yetki ve teslim kanıtı kuralları (veritabanına dokunmayan saf fonksiyonlar).
const PROOF_MAX_DISTANCE_KM = 1; // imza ancak kamyon müşterinin kapısındayken alınır
const SIGNATURE_MAX_CHARS = 90000; // express.json sınırı 100 KB
const SIGNATURE_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

// Sürücü her şeyi okuyabilir ama yalnızca kendi teslim ekranından yazabilir.
function roleAllows(role, method, path) {
  if (role !== 'DRIVER' || method === 'GET' || method === 'HEAD') return true;
  return path.toLowerCase().startsWith('/driver/');
}

const orderBarcode = (order) => order.orderNumber || `ORD-${order.id}`;

// Teslim edilmiş ama imzasız sipariş sonradan imzalanabilir; yoldaki sipariş için kamyon kapıda olmalı.
function canSign({ order, delivery, distanceKm }) {
  if (!delivery || order.signatureData) return false;
  if (order.status === 'TESLIM_EDILDI') return true;
  return order.status === 'DAGITIMDA' && delivery.status === 'Yolda' && distanceKm <= PROOF_MAX_DISTANCE_KM;
}

// Geçerliyse null, değilse { status, detail } döner.
function proofProblem({ user, order, delivery, distanceKm, recipientName, signatureData, barcodeScanned }) {
  if (user.role !== 'ADMIN' && !(user.role === 'DRIVER' && user.vehicleId && user.vehicleId === order.assignedVehicleId)) {
    return { status: 403, detail: 'Yalnızca siparişi taşıyan aracın sürücüsü teslimat onaylayabilir.' };
  }
  if (!delivery) return { status: 409, detail: 'Bu sipariş bir kamyon teslimatında değil.' };
  if (order.signatureData) return { status: 409, detail: 'Bu teslimat zaten imzalanmış.' };
  if (!canSign({ order, delivery, distanceKm })) return { status: 409, detail: 'Kamyon henüz müşteriye varmadı.' };
  if (typeof barcodeScanned !== 'string' || barcodeScanned.trim().toLowerCase() !== orderBarcode(order).toLowerCase()) {
    return { status: 400, detail: 'Okutulan barkod bu siparişe ait değil.' };
  }
  if (typeof recipientName !== 'string' || !recipientName.trim() || recipientName.trim().length > 100) {
    return { status: 400, detail: 'Teslim alan kişinin adı zorunludur (en fazla 100 karakter).' };
  }
  if (typeof signatureData !== 'string' || signatureData.length > SIGNATURE_MAX_CHARS || !SIGNATURE_RE.test(signatureData)) {
    return { status: 400, detail: 'Geçerli bir imza görseli gerekli.' };
  }
  return null;
}

module.exports = { roleAllows, orderBarcode, canSign, proofProblem };
