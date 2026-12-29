import * as THREE from 'three';
// Prosedurel bina cephesi: dunya olceginde kat ve pencere izgarasi, sahte ic mekan derinligi, gece isiklari.
// aBilgi = (stil, rastgele, zemin, tepe)  stil: 0 cam 1 serit 2 tugla 3 beton 4 siva 5 fabrika (metal panel)
export function cepheMalzemesi(ortak) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uGece = ortak.uGece;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aBilgi; attribute vec3 aYari; varying vec4 vB; varying vec3 vY; varying vec3 vNo; varying vec3 vYari; varying vec3 vBak; varying vec3 vTa, vTb;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vB = aBilgi; vYari = aYari; vY = position * aYari; vNo = normal;
      vec3 dunya = (modelMatrix * instanceMatrix * vec4(position,1.)).xyz; vec3 g = dunya - cameraPosition;
      mat3 R = mat3(normalize(instanceMatrix[0].xyz), normalize(instanceMatrix[1].xyz), normalize(instanceMatrix[2].xyz)); vBak = g * R;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uGece; varying vec4 vB; varying vec3 vY; varying vec3 vNo; varying vec3 vYari; varying vec3 vBak;
      float h1(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
      float gur(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
      float kutuM(vec2 p, vec2 a, vec2 b, vec2 w){ vec2 q = smoothstep(a-w,a+w,p)*(1.-smoothstep(b-w,b+w,p)); return q.x*q.y; }
      vec3 gIsik; float gPuruz, gMetal; vec3 gEgim;`)
      .replace('#include <color_fragment>', `
      float stil = vB.x, rn = vB.y; gIsik = vec3(0.); gPuruz = .88; gMetal = 0.; gEgim = vec3(0.);
      vec3 taban; bool cati = abs(vNo.y) > .5;
      if (stil < .5) taban = mix(vec3(.20,.24,.27), vec3(.34,.36,.36), rn);
      else if (stil < 1.5) taban = mix(vec3(.62,.61,.58), vec3(.40,.42,.44), step(.5,rn));
      else if (stil < 2.5) taban = mix(vec3(.38,.19,.135), vec3(.52,.37,.27), fract(rn*3.7));
      else if (stil < 3.5) taban = mix(vec3(.63,.59,.52), vec3(.50,.50,.48), fract(rn*5.3));
      else if (stil > 4.5) taban = rn<.4 ? vec3(.60,.62,.63) : rn<.65 ? vec3(.68,.66,.61) : rn<.85 ? vec3(.36,.44,.52) : vec3(.52,.55,.50);
      else { float s = rn*7.; taban = s<1.5 ? vec3(.68,.63,.53) : s<2.6 ? vec3(.70,.69,.65) : s<3.5 ? vec3(.66,.52,.40) : s<4.3 ? vec3(.68,.60,.40) : s<5.2 ? vec3(.52,.55,.54) : s<6. ? vec3(.60,.44,.38) : vec3(.55,.57,.47); }
      if (cati) {
        float n = gur(vY.xz*.35+rn*50.)*.6+gur(vY.xz*2.1)*.4; vec2 k = vYari.xz-abs(vY.xz);
        diffuseColor.rgb = mix(vec3(.17,.17,.165), vec3(.36,.35,.33), rn*.6+n*.35) * (min(k.x,k.y) < .35 ? 1.35 : 1.); gPuruz = .95;
      } else {
        bool xy = abs(vNo.x) > .5; float yat = xy ? vY.z : vY.x, yari = xy ? vYari.z : vYari.x; float yz = vY.y + vYari.y + vB.z; // yerden yukseklik
        bool fab = stil > 4.5, siva = stil > 3.5 && !fab; float tepe = vB.w, kat = fab ? tepe : siva ? 3.2 : 3.5; float zeminKat = fab ? 0. : siva ? 3.7 : 4.6;
        float hedefG = stil < .5 ? 1.6 : stil < 1.5 ? 2.4 : stil < 2.5 ? 3.0 : fab ? 6. : 3.4; float adet = max(1., floor(2.*yari/hedefG)), gen = 2.*yari/adet;
        bool dukkan = yz < zeminKat; float ky = dukkan ? yz/zeminKat : (yz-zeminKat)/kat; float kno = dukkan ? -1. : floor(ky);
        vec2 uv = vec2((yat+yari)/gen, dukkan ? ky : fract(ky)); float cno = floor(uv.x); uv.x = fract(uv.x);
        float yuzId = (xy ? 11. : 0.) + sign(vNo.x+vNo.z)*3. + rn*97.; vec2 hu = vec2(cno, kno) + yuzId; vec2 w = fwidth(vec2((yat+yari)/gen, ky))*.75 + .0015;
        float uzak = clamp(max(w.x,w.y)*1.6, 0., 1.);
        vec2 a, b; if (dukkan) { a=vec2(.05,.10); b=vec2(.95,.80);} else if (stil<.5){ a=vec2(.03,.05); b=vec2(.97,.97);} else if (stil<1.5){ a=vec2(-.1,.30); b=vec2(1.1,.90);} else if (stil<2.5){ a=vec2(.27,.24); b=vec2(.73,.83);} else { a=vec2(.16,.22); b=vec2(.84,.86);}
        if (siva && !dukkan) { a=vec2(.27,.26); b=vec2(.73,.84); }
        if (fab) { a=vec2(.04,.70); b=vec2(.96,.82); }
        if (yari < .8) { a = vec2(2.); b = vec2(2.); }
        float cam = kutuM(uv,a,b,w); float golge = kutuM(uv,a,b,w) - kutuM(uv, a+vec2(.035,.0), b-vec2(.035,.09), w);
        float kir = gur(vec2(yat*.25, yz*.07)+rn*31.)*.5 + gur(vec2(yat*1.7, yz*.5))*.25; vec3 duvar = taban*(.78+kir*.5);
        if (stil > 1.5 && stil < 2.5) { vec2 t = vec2(yat/.24, yz/.075); t.x += .5*mod(floor(t.y),2.); vec2 d = abs(fract(t)-.5); float u = 1.-clamp(fwidth(t.y)*1.4,0.,1.); duvar *= mix(1., (.86+.25*h1(floor(t)))*(max(d.x*1.0,d.y) > .43 ? 1.22 : 1.), u); }
        if (fab) { duvar *= 1. + .13*sin(yat*18.)*(1.-clamp(fwidth(yat)*9.,0.,1.)); if (yari > 6. && h1(hu+17.) < .24) { float kapi = kutuM(vec2(uv.x, yz/4.2), vec2(.14,-1.), vec2(.86,1.), w); duvar = mix(duvar, vec3(.42,.44,.45)*(.88+.2*step(.5,fract(yz*3.))*(1.-uzak)), kapi); } }
        else if (stil > 2.5 && !siva) { float ek = step(.965, fract(ky)) + step(.985, uv.x); duvar *= 1.-.22*min(ek,1.)*(1.-uzak); }
        if (stil < .5) duvar = mix(taban*.8, vec3(.55,.57,.58), .25);
        if (!dukkan && stil > 1.5) duvar *= 1. + .16*smoothstep(.0,.02,ky-floor(ky))*(1.-smoothstep(.05,.07,fract(ky)));
        if (yz > tepe-1.1) { cam = 0.; golge = 0.; duvar *= 1.1; }
        // sahte oda: bakis isini odanin duvar/taban/tavanina carptirilir
        vec3 bak = normalize(vBak); vec2 r2 = xy ? vec2(bak.z, bak.y) : vec2(bak.x, bak.y); float ic = max(1e-3, abs(xy ? bak.x : bak.z));
        vec2 q = uv + r2/ic*vec2(3.2/gen, 3.2/kat)*.55; float derin = .55; vec2 tasma = max(abs(q-.5)-.5, 0.); float oran = 1./(1.+3.*max(tasma.x,tasma.y));
        float perde = fab ? 0. : step(.62, h1(hu+3.1)); vec3 oda = mix(vec3(.10,.095,.09), vec3(.30,.27,.23), h1(hu+7.)) * mix(.35, 1., oran); 
        if (tasma.y > tasma.x && r2.y > 0.) oda *= 1.35; float perdeY = perde*step(.35+.5*h1(hu+9.), uv.y); oda = mix(oda, vec3(.52,.50,.46)*(.8+.2*sin(uv.x*gen*28.)), perdeY*.8);
        vec3 camR = stil < .5 ? mix(vec3(.035,.06,.075), vec3(.06,.075,.07), rn) : vec3(.045,.05,.055); camR = mix(oda*.55, camR, stil<.5 ? .72 : .4);
        if (dukkan) { vec2 rf = vec2(uv.x*gen*4.5, ky*8.); vec3 mal = mix(vec3(.2+.6*h1(floor(rf)+hu)), vec3(h1(floor(rf)+hu), h1(floor(rf)+hu+4.), h1(floor(rf)+hu+8.)), .28); float raf = step(.12,fract(rf.y))*step(.08,fract(rf.x))*(1.-uzak); camR = mix(vec3(.19,.165,.135), mal*.45, raf*.42*step(ky,.62))*mix(.55,1.1,oran);
          if (h1(hu+41.) < .28) { camR = vec3(.36,.37,.37)*(.8+.3*step(.5,fract(yz*7.))*(1.-uzak)); perdeY = 1.; } }
        diffuseColor.rgb = mix(duvar, camR, cam); diffuseColor.rgb *= 1.-golge*.55; 
        float cercev = 0.; if (stil > 1.5 && !dukkan) { cercev = cam*(1.-smoothstep(.0,.012+w.x, abs(uv.x-.5)-.004)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5,.49,.46), cercev*.8*(1.-uzak)); }
        gPuruz = mix(.9, stil<.5 ? .06 : .12, cam*(1.-cercev)); gMetal = cam*(stil<.5 ? .72 : .25);
        gEgim = (vec3(h1(hu+1.7), h1(hu+5.3), h1(hu+8.8))-.5) * cam * .035;
        // gece: pencerelerin bir kismi yanar
        float yanik = step(dukkan ? .3 : (stil<1.5 ? .5 + .45*h1(vec2(kno,yuzId)) : .7), h1(hu+13.7)); vec3 sic = mix(vec3(1.,.62,.28), vec3(.82,.90,1.), step(stil<1.5 ? .45 : .82, h1(hu+17.)));
        vec3 yakinI = sic*(.12+.5*h1(hu+23.)*h1(hu+29.))*(.25+oda*4.5)*mix(1.,.6,perdeY)*(.55+.75*smoothstep(.1,1.,uv.y)); gIsik = cam*yanik*yakinI*(1.-cercev*.8)*uGece*(dukkan ? 1.5 : 1.);
        diffuseColor.rgb *= mix(.55, 1., smoothstep(0., 7., yz));
      }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gPuruz;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize(normal + gEgim);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gIsik;');
  };
  return m;
}

// Zemin: asfalt, serit, yaya gecidi, kaldirim, cim. Tek duzlem, yol dizileri uniform olarak gelir.
export function zeminMalzemesi(sehir, ortak) {
  const dik = sehir.yollar.filter((y) => y.dik), yat = sehir.yollar.filter((y) => !y.dik), v = (l) => l.map((y) => new THREE.Vector2(y.orta, y.genislik / 2));
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uDik: { value: v(dik) }, uYat: { value: v(yat) }, uS: { value: new THREE.Vector2(sehir.X, sehir.Y) }, uGece: ortak.uGece });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vP = vec2(position.x, -position.z);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vP; uniform vec2 uDik[${dik.length}]; uniform vec2 uYat[${yat.length}]; uniform vec2 uS; uniform float uGece; float gP; vec3 gI;
      float h1(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
      float gur(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
      float cizgi(float d, float y){ float w = fwidth(d)+.005; return 1.-smoothstep(y-w, y+w, abs(d)); }`)
      .replace('#include <color_fragment>', `
      vec2 a = vec2(1e3, 1.), b = vec2(1e3, 1.); // (merkeze uzaklik, yari genislik)
      for (int i=0;i<${dik.length};i++) if (abs(vP.x-uDik[i].x)-uDik[i].y < abs(a.x)-a.y) a = vec2(vP.x-uDik[i].x, uDik[i].y);
      for (int i=0;i<${yat.length};i++) if (abs(vP.y-uYat[i].x)-uYat[i].y < abs(b.x)-b.y) b = vec2(vP.y-uYat[i].x, uYat[i].y);
      float kal = 3.2, ya = a.y-kal, yb = b.y-kal; float da = abs(a.x)-ya, db = abs(b.x)-yb; float n = gur(vP*.12)*.5+gur(vP*.9)*.3+gur(vP*7.)*.2; bool ic = abs(vP.x)<uS.x && abs(vP.y)<uS.y;
      float d = min(da, db); vec3 c; gP = .93; gI = vec3(0.);
      if (d < 0. ) { // yol
        c = vec3(.085,.087,.092)*(.75+n*.55); c *= 1.-.25*smoothstep(.55,.8,gur(vP*.05+9.)); gP = .82+.12*n;
        bool kav = da<0. && db<0.; float ser = 0., asi = .75+.35*gur(vP*3.);
        if (!kav) { vec2 k = da<0. ? a : b; float boy = da<0. ? vP.y : vP.x; float obur = da<0. ? db : da; float y = da<0. ? ya : yb;
          if (obur < 4.4 && obur > 1.) ser = step(.5, fract(k.x/1.1)); // yaya gecidi
          else if (obur < 6. && obur > 5.3 && k.x*(da<0. ? 1. : -1.)*sign(1.) > .2) ser = 1.;
          else if (obur > 6.) { ser = max(cizgi(k.x-.16,.06), cizgi(k.x+.16,.06)); c = mix(c, vec3(.62,.42,.08), ser*asi*.85); ser = cizgi(abs(k.x)-y*.5,.07)*step(.5,fract(boy/7.)); ser = max(ser, cizgi(abs(k.x)-y+.35,.05)); } }
        c = mix(c, vec3(.66,.66,.63), ser*asi*.85);
      } else if (min(abs(a.x)-a.y, abs(b.x)-b.y) < 4. || !ic) { // kaldirim
        vec2 t = vP/1.2; vec2 f = abs(fract(t)-.5); float der = (max(f.x,f.y) > .485 ? .82 : 1.); c = vec3(.27,.26,.245)*(.8+.35*n)*mix(der,1.,clamp(fwidth(t.x)*2.,0.,1.))*(.92+.14*h1(floor(t)));
        if (d < .22) c = vec3(.38,.37,.35); if (!ic) c = vec3(.16,.19,.13)*(.7+.6*n);
      } else c = vec3(.24,.235,.22)*(.8+.35*n);
      diffuseColor.rgb = c;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gP;');
  };
  return m;
}
