/* Bizimevler 1 · 3D site modeli (Kontrol Merkezi › 3D › 🏙️ Model)
   Yerleşim hava fotoğrafından (harita-hd.jpg) kamera kalibrasyonuyla çıkarıldı.
   Blok adları Kontrol Merkezi'nin 2D haritasındaki yerlerden otomatik eşlenir (en yakın kule / uzun binanın yarısı).
   Kontrol Merkezi arıza durumunu window.M3.veri({konum, durum}) ile gönderir; bloğa dokununca parent.blokDetay(id) çağrılır. */
// Yerleşim fotoğraftan kamera kalibrasyonuyla çıkarıldı. Koordinat: x = sağ, w = ileri (metre), three.js z = -w.
import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';

/* ---------- kalibrasyon ---------- */
const H=165,CX=1000,CY=622,vv=[110,1978],ss=[435,-1140];
const F=Math.sqrt(-(vv[0]*ss[0]+vv[1]*ss[1]));
const dn=new THREE.Vector3(vv[0],vv[1],F).normalize(),st=new THREE.Vector3(ss[0],ss[1],F).normalize(),rt=new THREE.Vector3().crossVectors(dn,st);
const px=(x,y)=>{const r=new THREE.Vector3(x-CX,y-CY,F),k=H/r.dot(dn);return[r.dot(rt)*k,r.dot(st)*k]};
const P=(...a)=>a.map(q=>px(...q));

let seed=7;const R=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
const rr=(a,b)=>a+R()*(b-a);

const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));const KUCUK=Math.min(innerWidth,innerHeight)<700||/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate=false;renderer.toneMapping=THREE.ACESFilmicToneMapping;document.body.prepend(renderer.domElement);
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,1,3000);
scene.fog=new THREE.Fog(0xbcd6e8,700,1900);
const controls=new OrbitControls(camera,renderer.domElement);
Object.assign(controls,{enableDamping:true,maxPolarAngle:1.53,minDistance:12,maxDistance:900});

/* ---------- malzemeler ---------- */
const M=(c,o={})=>new THREE.MeshStandardMaterial({color:c,roughness:.9,...o});
function tex(size,rep,fn){const c=document.createElement('canvas');c.width=c.height=size;fn(c.getContext('2d'),size);const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(1/rep,1/rep);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t}
const noise=(base,n,v)=>(g,s)=>{g.fillStyle=base;g.fillRect(0,0,s,s);for(let i=0;i<n;i++){g.fillStyle=R()<.5?`rgba(0,0,0,${R()*v})`:`rgba(255,255,220,${R()*v})`;const d=1+R()*3;g.fillRect(R()*s,R()*s,d,d)}};
const paver=(base)=>(g,s)=>{noise(base,2500,.06)(g,s);g.strokeStyle='rgba(0,0,0,.09)';const k=s/16;for(let y=0;y<16;y++){g.strokeRect(-1,y*k,s+2,k);for(let x=0;x<8;x++){g.beginPath();const X=(x*2+(y%2))*k;g.moveTo(X,y*k);g.lineTo(X,y*k+k);g.stroke()}}};
const m={
 grass:M('#fff',{map:tex(512,14,noise('#628a35',9000,.13))}),field:M('#fff',{map:tex(512,40,noise('#58952f',9000,.10))}),
 road:M('#fff',{map:tex(256,5,paver('#b9b0a8'))}),path:M('#fff',{map:tex(256,4,paver('#d3cabb'))}),asph:M('#fff',{map:tex(256,8,noise('#85878a',4000,.07))}),
 park:M('#fff',{map:tex(256,4,paver('#c3beb8'))}),curb:M('#dcd8d0'),sand:M('#b9a58c'),soil:M('#6b5a3c'),red:M('#b0434a'),court:M('#6f9c83'),turf:M('#1c9440'),line:M('#e9efe9'),coping:M('#e7e1d4'),
 wall:M('#e6e8ee'),wallB:M('#efedea'),roof:M('#757c86'),dark:M('#565b66'),slab:M('#f2f2f4'),pink:M('#cdbcb8'),tile:M('#bd5432'),white:M('#fafafa'),yellow:M('#c5a453'),maroon:M('#5b2530'),
 beige:M('#d6c6b4'),beige2:M('#b5a08a'),trunk:M('#5d432c'),metal:M('#4e565a',{metalness:.5,roughness:.5}),
 glass:M('#39434f',{roughness:.15,metalness:.35}),lit:M('#39434f',{roughness:.3,emissive:'#ffbf66',emissiveIntensity:0}),
 rail:M('#c2cbd3',{roughness:.3}),lamp:M('#f4eed8',{emissive:'#ffdd99',emissiveIntensity:0}),tyre:M('#1c1c1e'),cglass:M('#1a222b',{roughness:.1}),
 water:M('#2f9bd8',{roughness:.12,metalness:.1,emissive:'#0a4a78',emissiveIntensity:.25}),redS:M('#d0222b')};

/* ---------- zemin: derinlik yazmadan sırayla boyanan katmanlar ---------- */
let layer=-1000;const hard=[],towerBoxes=[];
const flatMat=new Map();
function flat(pts,mat,solid=true){
 if(!flatMat.has(mat)){const c=mat.clone();c.depthWrite=false;c.side=THREE.DoubleSide;flatMat.set(mat,c)}
 const s=new THREE.Shape(pts.map(p=>new THREE.Vector2(p[0],p[1])));
 const g=new THREE.ShapeGeometry(s);g.rotateX(-Math.PI/2);
 const n=g.attributes.normal;for(let i=0;i<n.count;i++)n.setXYZ(i,0,1,0);
 const me=new THREE.Mesh(g,flatMat.get(mat));me.renderOrder=layer++;me.receiveShadow=true;me.material.shadowSide=THREE.FrontSide;scene.add(me);
 if(solid)hard.push(pts);return me}
function ribbonPts(pts,wd,smooth){
 if(smooth)pts=new THREE.CatmullRomCurve3(pts.map(p=>new THREE.Vector3(p[0],0,p[1])),false,'centripetal').getSpacedPoints(pts.length*9).map(v=>[v.x,v.z]);
 const L=[],Rr=[];pts.forEach((p,i)=>{const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],l=Math.hypot(b[0]-a[0],b[1]-a[1])||1,nx=-(b[1]-a[1])/l*wd/2,ny=(b[0]-a[0])/l*wd/2;L.push([p[0]+nx,p[1]+ny]);Rr.push([p[0]-nx,p[1]-ny])});
 return[...L,...Rr.reverse()]}
const ribbon=(pts,wd,mat,smooth,edge)=>{if(edge)flat(ribbonPts(pts,wd+edge*2,smooth),m.curb,false);return flat(ribbonPts(pts,wd,smooth),mat)};
const outline=(pts,wd,mat)=>ribbonPtsClosed(pts,wd,mat);
function ribbonPtsClosed(pts,wd,mat){pts.forEach((p,i)=>flat(ribbonPts([p,pts[(i+1)%pts.length]],wd),mat,false))}
const rect=(x0,w0,x1,w1)=>[[x0,w0],[x1,w0],[x1,w1],[x0,w1]];
const ell=(x,w,a,b,n=40)=>Array.from({length:n},(_,i)=>[x+Math.cos(i/n*6.2832)*a,w+Math.sin(i/n*6.2832)*b]);
const rrect=(x0,w0,x1,w1,r=3)=>{const o=[];for(const[cx,cy,s]of[[x1-r,w1-r,0],[x0+r,w1-r,1],[x0+r,w0+r,2],[x1-r,w0+r,3]])for(let i=0;i<=5;i++){const a=(s+i/5)*Math.PI/2;o.push([cx+Math.cos(a)*r,cy+Math.sin(a)*r])}return o};
const road=(pts,mat=m.road)=>{flat(pts,mat);ribbonPtsClosed(pts,.5,m.curb)};
const lawn=pts=>{const me=flat(pts,m.grass,false);ribbonPtsClosed(pts,.45,m.curb);return me};

/* ---------- örneklenmiş kutular ---------- */
const bins=new Map(),cube=new THREE.BoxGeometry(1,1,1);
const box=(mat,x,w,y,sx,sw,sy,ry=0)=>{if(!bins.has(mat))bins.set(mat,[]);bins.get(mat).push([x,y+sy/2,-w,sx,sy,sw,ry])};
function flush(){const o=new THREE.Object3D();for(const[mat,l]of bins){const i=new THREE.InstancedMesh(cube,mat,l.length);l.forEach((b,k)=>{o.position.set(b[0],b[1],b[2]);o.scale.set(b[3],b[4],b[5]);o.rotation.set(0,b[6],0);o.updateMatrix();i.setMatrixAt(k,o.matrix)});i.castShadow=mat!==m.glass&&mat!==m.lit&&mat!==m.line;i.receiveShadow=true;i.frustumCulled=false;scene.add(i)}}
function extr(pts,y,h,mat){const g=new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p=>new THREE.Vector2(...p))),{depth:h,bevelEnabled:false});g.rotateX(-Math.PI/2);const me=new THREE.Mesh(g,mat);me.position.y=y;me.castShadow=me.receiveShadow=true;scene.add(me);return me}
const segs=(pts,fn)=>pts.forEach((a,i)=>{const b=pts[(i+1)%pts.length],dx=b[0]-a[0],dw=b[1]-a[1],l=Math.hypot(dx,dw);fn(a,b,l,Math.atan2(dw,dx),dw/l,-dx/l,dx/l,dw/l)});

/* ---------- bloklar ---------- */
const FL=16,FH=3,TH=49.5,labels=[],KULE=[];
function winRow(x,w,y,ww,wh,ang,nx,nw){
 box(m.slab,x+nx*.02,w+nw*.02,y-.12,ww+.3,.14,wh+.24,ang);
 box(R()<.42?m.lit:m.glass,x+nx*.07,w+nw*.07,y,ww,.14,wh,ang)}
const planA=[[-9.5,-11.5],[1.5,-11.5],[1.5,-12.7],[9,-12.7],[9,-9.5],[11,-9.5],[11,-1.6],[9.6,-1.6],[9.6,1.6],[11,1.6],[11,9.5],[9,9.5],[9,12.5],[-1.5,12.5],[-1.5,11.5],[-9.5,11.5],[-9.5,9],[-11,9],[-11,1.6],[-9.6,1.6],[-9.6,-1.6],[-11,-1.6],[-11,-9],[-9.5,-9]];
function planB(a,b){ // zikzak çıkmalı uzun cepheler
 const o=[],n=Math.max(2,Math.round(b*2/10)),q=b*2/n;
 o.push([-a+1.5,-b],[0,-b],[0,-b-1],[a-1.5,-b-1],[a-1.5,-b]);
 for(let i=0;i<n;i++){const s=-b+i*q;o.push([a,s+1.2],[a,s+q-1.2],[a-1.2,s+q-1.2],[a-1.2,s+q+1.2-(i==n-1?1.2:0)])}
 o.push([0,b],[-a+1.5,b]);
 for(let i=n-1;i>=0;i--){const s=-b+i*q;o.push([-a+1.2,s+q-1.2],[-a,s+q-1.2],[-a,s+1.2],[-a+1.2,s+1.2])}
 return o.filter((p,i)=>i==0||Math.hypot(p[0]-o[i-1][0],p[1]-o[i-1][1])>.05)}
function roofTop(x,w,pts,a,b,long){
 const ins=pts.map(p=>[p[0]*.965+x*.035,p[1]*.965+w*.035]);
 extr(ins,TH,.12,m.roof);
 segs(pts,(p,q,l,ang,nx,nw)=>box(m.white,(p[0]+q[0])/2-nx*.2,(p[1]+q[1])/2-nw*.2,TH,l+.4,.4,1.1,ang));
 const cores=long?[-b*.45,b*.45]:[1];
 for(const c of cores){
  box(m.beige,x,w+c,TH,a*1.5,5,2.6);box(m.white,x+1.5,w+c,TH,4.6,5.4,4.4);
  for(const s of[-1,1]){box(m.yellow,x+1.5+s*5.2,w+c-2.6,TH+2.5,5,.35,.35);box(m.yellow,x+1.5+s*5.2,w+c+2.6,TH+2.5,5,.35,.35)}
  box(m.dark,x-3,w+c-3.6,TH,3,1.6,1.4);
  for(const[ax,aw]of[[-5,-5],[4,-6],[5,5.5],[-2,6]])box(m.white,x+ax*.9,w+c+aw,TH,1.1,1.1,1.2)}
}
function tower(name,x,w,type,W=22,D=23){
 const a=W/2,b=D/2,wide=W>D,base=type=='A'?planA:wide?planB(b,a).map(p=>[-p[1],p[0]]):planB(a,b);
 const pts=base.map(p=>[p[0]+x,p[1]+w]);
 const kme=extr(pts,0,TH,(type=='A'?m.wall:m.wallB).clone());KULE.push({x,w,W,D,pts,me:kme,renk:kme.material.color.getHex()});towerBoxes.push([x-a-1,w-b-1.5,x+a+1,w+b+1.5]);
 labels.push([name,x,w]);
 roofTop(x,w,pts,Math.min(a,11),b,type!='A'&&D>30);
 flat(rect(x-a-2,w-b-2.5,x+a+2,w+b+2.5),m.path,false);
 segs(pts,(p,q,l,ang,nx,nw,tx,tw)=>{
  if(l<2){ if(type=='B'&&l<1.6)return; return}
  const side=type=='B'&&(wide?Math.abs(nw):Math.abs(nx))>.9;
  if(side){ // çizgili balkonlu cephe
   const X=(p[0]+q[0])/2,Wc=(p[1]+q[1])/2,outer=l>3.5;
   if(outer){const bw=Math.min(3.2,l*.42);
    for(let f=0;f<FL;f++){const y=1+f*FH;
     const bx=X-tx*l*.22,bwz=Wc-tw*l*.22;
     box(m.dark,bx+nx*.05,bwz+nw*.05,y+.1,bw,.12,2.4,ang);
     box(m.slab,bx+nx*.6,bwz+nw*.6,y-.15,bw+.2,1.2,.2,ang);box(m.white,bx+nx*1.15,bwz+nw*1.15,y,bw+.2,.1,1,ang);
     if(f)winRow(X+tx*l*.26,Wc+tw*l*.26,y+.8,1.4,1.4,ang,nx,nw)}
   }else box(m.dark,X+nx*.03,Wc+nw*.03,0,l*.9,.1,TH-.5,ang),Array.from({length:FL},(_,f)=>box(m.glass,X+nx*.08,Wc+nw*.08,1.9+f*FH,.8,.12,1.2,ang));
   return}
  const n=Math.max(1,Math.round(l/2.75)),balc=l>9?n-1:-1;
  for(let f=0;f<FL;f++){const y=1+f*FH;
   for(let i=0;i<n;i++){const t=(i+.5)/n*l,X=p[0]+tx*t,Wc=p[1]+tw*t;
    if(i==balc&&f){ // girintili/çıkmalı balkon
     box(m.pink,X+nx*.04,Wc+nw*.04,y+.1,2.3,.1,2.5,ang);box(m.glass,X+nx*.1,Wc+nw*.1,y+.2,1.6,.1,2,ang);
     box(m.slab,X+nx*.55,Wc+nw*.55,y-.12,2.4,1.1,.18,ang);box(m.rail,X+nx*1.05,Wc+nw*1.05,y+.05,2.4,.08,.95,ang)
    }else if(f==0&&i==(n>>1)&&n>1){box(m.dark,X+nx*.06,Wc+nw*.06,0,2.2,.12,2.6,ang);box(m.slab,X+nx*1,Wc+nw*1,2.8,3.4,2.2,.22,ang)}
    else winRow(X,Wc,y+.75,n>1?1.25:1.05,1.3,ang,nx,nw)}}
 });
}

/* ========== YERLEŞİM ========== */
flat(rect(-2500,-2500,2500,2500),m.field,false);
const bound=[[-317,258],[-342,322],[-324,395],[-254,446],[-170,453],[-79,437],[63,425],[114,409],[122,276],[103,273],[101,234],[90,146],[85,137],[51,108],[37,99],[15,103],[-22,103],[-42,113],[-68,124],[-70,153],[-140,156]];
// çevre yolları
ribbon([[-900,420],[-560,400],[-420,388],[-335,405],[-258,456],[-170,465],[-79,455],[65,443],[133,425]],12,m.asph,true,.5);
ribbon([[190,900],[160,650],[138,520],[131,440],[134,385],[152,325],[210,265],[420,120],[800,-80]],13,m.asph,true,.7);
ribbon([[184,700],[170,600],[156,525],[162,492],[185,480],[230,490],[300,530],[420,640]],9,m.asph,true,.5);
ribbon([[205,900],[215,680],[300,540],[520,400],[900,260]],26,m.asph,true,.7);
ribbon([[133,425],[150,470],[170,545]],6,m.asph,true,.4);
ribbon([[-260,458],[-240,620],[-235,900]],8,m.asph,false,.4);ribbon([[-150,465],[-146,900]],7,m.path);
ribbon([[-400,390],[-470,620],[-520,900]],9,m.asph,false,.4);ribbon([[122,285],[220,250]],4,m.path);
for(const[x0,x1]of[[-87,-40],[-20,45],[52,105]])flat(rect(x0-6,480,x1+6,520),m.park,false);
flat(rect(-385,455,-255,500),m.park,false);flat(rect(-440,392,-372,425),m.park,false);

flat(bound,m.grass,false);
// ana yollar
road([[-317,259],[-341,320],[-332,320],[-306,270],[-206,215],[-173,193],[-144,177],[-110,170],[-63,167],[-29,170],[-29,163],[7,161],[33,162],[33,400],[47,400],[47,206],[56,206],[56,163],[53,149],[38,149],[14,149],[14,104],[-20,104],[-20,108.5],[4,109],[4,148],[-26,148],[-26,118],[-43,118],[-43,150],[-70,153],[-140,156]]);
road(rect(-20,162,-6,408));road(rrect(-118,166,-106,345,2));
ribbon([[-255,437],[-170,444],[-79,429],[0,416],[46,404]],8,m.road);
road(rect(-229,228,-216,438));ribbon([[-222,228],[-205,212]],9,m.road);ribbon([[-336,318],[-319,392],[-255,437]],7,m.road);
// kırmızı çatılı yapı çevresi, rampa
flat(rect(-146,177,-122,197),m.park);lawn(rrect(-127,171,-119,192,2));
flat([[-100,172],[-76,171],[-76,180],[-84,181],[-96,187],[-98,186]],m.park);box(m.white,-91,185,0,13,.5,1.4,-.35);
// otoparklar
road(rect(55,163,77,206),m.park);road(rect(47,352,62,386),m.park);road(rect(-20,172,-24,400),m.park);road(rect(47,250,55,305),m.park);road(rect(82,335,100,368),m.park);
road([[-62,163.5],[-26,160],[-26,169],[-62,167]],m.park);road(rect(82,200,96,230),m.park);
// yürüyüş yolları
const path=(p,wd=2.2,s)=>ribbon(p,wd,m.path,s,.15);
path([[-171,190],[-171,444]],4.5);path([[-66,166],[-66,430]],4.5);
for(const w of[250,266,206,181,330,398])path([[-76,w],[-66,w]]);
for(const w of[218,256,290,325,360,400])path([[-176,w],[-171,w]]);
path([[-106,253],[-66,253]]);path([[-171,279],[-106,279]],3);path([[-171,343],[-106,343]],3);path([[-171,228],[-124,228]],3);path([[-123,197],[-123,345]],3);path([[-171,418],[-100,418]],3);
for(const w of[268,330])path([[-282,w],[-229,w]]);path([[-282,250],[-250,243]]);path([[-206,250],[-171,250]]);path([[-206,310],[-171,310]]);
for(const w of[192,259,326,395]){path([[-6,w],[1,w]]);path([[22,w],[33,w]])}path([[2,125],[4,125]]);path([[-26,125],[-19,125]]);path([[47,218],[57,218]]);path([[47,338],[51,338]]);path([[77,206],[96,206],[92,150]],2);
ribbon([[114,405],[119,282]],5,m.path);
// merkez park
const pk=(...a)=>path(P(...a),2.4,true);
flat(P([1185,243],[1215,262],[1220,290],[1195,312],[1160,305],[1150,280]),m.park,false);
flat(P([1075,490],[1060,520],[1055,560],[1075,585],[1090,580],[1085,540],[1095,505]),m.park,false);
pk([1150,208],[1145,225],[1165,245],[1140,265],[1135,290],[1160,315],[1155,340],[1120,365],[1110,395],[1125,430],[1115,460],[1080,480],[1045,510],[1035,550],[1050,590],[1045,610],[1000,630],[985,660],[995,700],[1022,730],[1020,782]);
pk([1080,482],[1120,495],[1160,525],[1155,555],[1110,590],[1052,602],[1080,632]);pk([1165,245],[1200,255],[1222,285],[1205,310],[1160,315]);
pk([1165,245],[1175,232],[1210,236],[1262,248]);pk([1125,495],[1215,525]);pk([1005,492],[1035,480],[1060,472],[1080,482]);pk([1120,690],[1060,705],[1022,730]);pk([1120,648],[1190,663]);
pk([1085,340],[1115,342],[1145,350]);pk([1035,425],[1080,428],[1125,430]);pk([1100,305],[1135,302]);
flat(ell(-43,202,13,13),m.curb);flat(ell(-43,202,12,12),m.sand,false);
function pool(p,k=1.12){const c=p.reduce((a,q)=>[a[0]+q[0]/p.length,a[1]+q[1]/p.length],[0,0]);flat(p.map(q=>[c[0]+(q[0]-c[0])*k,c[1]+(q[1]-c[1])*k]),m.coping);const w=flat(p,m.water,false);
 for(let i=0;i<4;i++)box(m.white,c[0]+rr(-.5,.5),c[1]+rr(-.5,.5),0,.12,.12,1+R()*1.2)}
const sm=p=>new THREE.CatmullRomCurve3(p.map(q=>new THREE.Vector3(q[0],0,q[1])),true).getPoints(60).map(v=>[v.x,v.z]);
pool(sm(P([1097,505],[1112,500],[1140,537],[1138,553],[1108,585],[1082,575],[1082,545])));
pool(sm(P([1168,275],[1190,264],[1212,280],[1208,292],[1190,305],[1164,300])));
flat(ell(-147,319,11,18),m.path);pool(ell(-147,319,7,13),1.08);flat(ell(-249,336,15,17),m.path);pool(sm([[-258,328],[-248,326],[-240,335],[-243,347],[-253,347],[-250,337]]),1.1);
// kortlar ve sahalar
const ln=(...r)=>ribbonPtsClosed(rect(...r),.25,m.line);
const rails=(x0,w0,x1,w1,h,mat=m.metal)=>segs(rect(x0,w0,x1,w1),(a,b,l,ang,nx,nw,tx,tw)=>{for(let t=0;t<=l;t+=4)box(mat,a[0]+tx*t,a[1]+tw*t,0,.14,.14,h);for(const y of[.6,h/2,h])box(mat,(a[0]+b[0])/2,(a[1]+b[1])/2,y,l,.06,.06,ang)});
flat(rect(-157,231,-127,274),m.red);flat(rect(-150,239,-134,266),m.court,false);ln(-150,239,-134,266);ln(-147,245,-137,260);flat(rect(-150,252.4,-134,252.6),m.line,false);rails(-157,231,-127,274,3.5);box(m.white,-142,252.5,.1,15,.1,.9);
function pitch(x0,w0,x1,w1,fence){flat(rect(x0,w0,x1,w1),m.turf);const c=(x0+x1)/2,d=(w0+w1)/2,W=x1-x0;ln(x0+1,w0+1,x1-1,w1-1);flat(rect(x0+1,d-.12,x1-1,d+.12),m.line,false);ribbonPtsClosed(ell(c,d,W*.16,W*.16,24),.22,m.line);
 for(const s of[-1,1]){const g=s<0?w0+1:w1-1;ln(c-W*.22,Math.min(g,g-s*5),c+W*.22,Math.max(g,g-s*5));for(const k of[-1,1])box(m.white,c+k*1.6,g,0,.15,.15,2.1);box(m.white,c,g,2.1,3.3,.15,.15)}if(fence)rails(x0-1,w0-1,x1+1,w1+1,5)}
pitch(-157,372,-127,413,true);pitch(21,117,32,141,false);
/* ---------- saha projektörleri: halı saha + tenis kortu; Kontrol Merkezi gerçek kart durumunu M3h.saha(id, açık) ile gönderir ---------- */
let NIGHT=0;
const isikDoku=(()=>{const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d'),r=g.createRadialGradient(128,128,0,128,128,128);r.addColorStop(0,'rgba(255,246,214,1)');r.addColorStop(.5,'rgba(255,236,180,.55)');r.addColorStop(1,'rgba(255,230,160,0)');g.fillStyle=r;g.fillRect(0,0,256,256);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t})();
const isikMat=(renk,map=isikDoku)=>new THREE.MeshBasicMaterial({color:renk,map,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,fog:true});
const SAHA={};
function projektor(id,ad,x0,w0,x1,w1){
 const bas=M('#30363f',{emissive:'#fff4cf',emissiveIntensity:0,roughness:.4}),cx=(x0+x1)/2,cw=(w0+w1)/2,Hp=12,o=1.8;
 const kose=[[x0-o,w0-o],[x1+o,w0-o],[x0-o,w1+o],[x1+o,w1+o]],koni=[];
 for(const[x,w]of kose){box(m.metal,x,w,0,.32,.32,Hp);const a=Math.atan2(cw-w,cx-x);box(m.metal,x+Math.cos(a)*.35,w+Math.sin(a)*.35,Hp-.5,.5,2.6,.3,a);box(bas,x+Math.cos(a)*.6,w+Math.sin(a)*.6,Hp-.25,.5,2.4,.9,a);
  const bp=V0(x+Math.cos(a)*.8,Hp,w+Math.sin(a)*.8),hd=V0(cx+(x-cx)*.15,0,cw+(w-cw)*.15),L=bp.distanceTo(hd);
  const g=new THREE.ConeGeometry(Math.max(x1-x0,w1-w0)*.24,L,28,1,true);g.translate(0,-L/2,0);
  const k=new THREE.Mesh(g,isikMat('#fff1c4',null));k.material.side=THREE.DoubleSide;k.position.copy(bp);k.quaternion.setFromUnitVectors(new THREE.Vector3(0,-1,0),hd.clone().sub(bp).normalize());k.renderOrder=6;k.visible=false;scene.add(k);koni.push(k)}
 const havuz=new THREE.Mesh(new THREE.PlaneGeometry(x1-x0+16,w1-w0+16),isikMat('#fff3d0'));havuz.rotation.x=-Math.PI/2;havuz.position.set(cx,.18,-cw);havuz.renderOrder=5;havuz.visible=false;scene.add(havuz);
 SAHA[id]={ad,bas,havuz,koni,on:false,v:0,p:V0(cx,Hp+5,cw),cx,cw};
}
const V0=(x,y,w)=>new THREE.Vector3(x,y,-w);
projektor('tenis','Tenis kortu',-157,231,-127,274);
projektor('halisaha','Halı saha',-157,372,-127,413);
function sahaKare(dt){for(const id in SAHA){const S=SAHA[id],h=S.on?1:0;if(S.v===h&&!S.kirp)continue;
  S.v=h>S.v?Math.min(1,S.v+dt*1.6):Math.max(0,S.v-dt*1.2);
  const tit=S.on&&S.v<1?(.75+.25*Math.sin(performance.now()/38)):1,v=S.v*tit;   // açılırken projektör titreşir
  S.bas.emissiveIntensity=v*(1.2+NIGHT*3.2);S.havuz.material.opacity=v*(.1+.3*NIGHT);S.havuz.visible=S.v>.002;
  for(const k of S.koni){k.material.opacity=v*(.012+.045*NIGHT);k.visible=S.v>.002}
  if(S.et){S.et.hidden=S.v<.5;S.et.style.display=S.et.hidden?'none':''}}}
// sağ alt bahçe
path([[40,99],[40,147]],2.4);ribbon([[15,104.5],[37,101],[51,110],[84,138]],2.4,m.path);path(P([1565,1095],[1690,1112],[1735,1085],[1755,1050],[1955,1090]),2.2,true);path([[15,104],[15,148]],1.6);
{const ar=(r)=>Array.from({length:31},(_,i)=>{const a=Math.PI*(1-.12)+i/30*Math.PI*1.2;return[51+Math.cos(a)*r,140+Math.sin(a)*r]});
 flat([...ar(11),...ar(6).reverse()],m.park);for(const r of[11,6]){const p=ar(r);for(let i=0;i<30;i++){const a=p[i],b=p[i+1];box(m.slab,(a[0]+b[0])/2,(a[1]+b[1])/2,0,Math.hypot(b[0]-a[0],b[1]-a[1])+.1,.35,1.1,Math.atan2(b[1]-a[1],b[0]-a[0]))}}
 road(rect(39,142,46,150),m.road)}
for(const q of P([1640,1130],[1785,1100])){flat(rect(q[0]-2.5,q[1]-2.5,q[0]+2.5,q[1]+2.5),m.path);pergola(...q)}
function pergola(x,w){for(const a of[-1.7,1.7])for(const b of[-1.7,1.7])box(m.trunk,x+a,w+b,0,.2,.2,2.6);for(let i=-2;i<=2;i++)box(m.slab,x+i*.9,w,2.6,.35,4.6,.18);box(m.trunk,x,w,.45,2,.8,.1)}

/* ---------- 17 blok ---------- */
[[-8,125],[12,192],[11,259],[11,326],[11,395],[62,338],[70,218],[75,148]].forEach((t,i)=>tower('A'+(i+1),...t,'A'));
tower('B1',-86,211,'B',21,43);tower('B2',-86,301,'B',20,42);tower('B3',-84,372,'B',21,42);
tower('B4',-191,226,'B',22,29);tower('B5',-188,288,'B',22,29);tower('B6',-187,355,'B',22,29);tower('B7',-188,428,'B',22,28);
tower('C1',-260,272,'B',44,23);tower('C2',-294,349,'B',44,28);

/* ---------- alçak yapılar ---------- */
const bld=(x0,w0,x1,w1,h,mat=m.wall,roof=m.beige)=>{box(mat,(x0+x1)/2,(w0+w1)/2,0,x1-x0,w1-w0,h);box(roof,(x0+x1)/2,(w0+w1)/2,h,x1-x0+.8,w1-w0+.8,.4);towerBoxes.push([x0,w0,x1,w1]);};
bld(-67,127,-47,145,4.5,m.beige,m.beige);bld(-52,107+10,-44,127,4,m.beige,m.beige);
bld(-31,287,-23.5,318,4.5,m.wall,m.slab);for(let w=290;w<316;w+=4)box(m.glass,-23.4,w,1,.1,2,2);
function hip(x,w,sx,sw,h,y){const g=new THREE.ConeGeometry(Math.SQRT1_2,h,4);g.rotateY(Math.PI/4);const me=new THREE.Mesh(g,m.tile);me.scale.set(sx,1,sw);me.position.set(x,y+h/2,-w);me.castShadow=true;scene.add(me)}
bld(-143,181,-131,192,4,m.white,m.white);hip(-137,186.5,15,14,3.5,4.4);
bld(83,377,109,406,6,m.white,m.white);for(let x=86;x<108;x+=3)box(m.glass,x,376.9,1.2,2.2,.1,3.4);
// kafe / çarşı
bld(64,272,80,296,5,m.wall,m.white);bld(56,264,64,300,3.6,m.wall,m.white);
for(let i=0;i<5;i++){const c=new THREE.Mesh(new THREE.CylinderGeometry(3.4,3.4,7.5,16,1,false,0,Math.PI),m.white);c.rotation.z=Math.PI/2;c.rotation.x=0;c.rotation.order='YXZ';c.rotation.set(Math.PI/2*0,Math.PI/2*0,Math.PI/2);c.position.set(60,3.8,-(268+i*7));c.castShadow=true;scene.add(c)}
flat(rect(54,255,78,264),m.sand);bld(62,256,76,262,3.2,m.maroon,m.tile);for(let i=0;i<9;i++)box(R()<.5?m.redS:m.white,56.5+R()*4,256+i*.9*5,0,1.6,1.6,.8);
// kırmızı totem
{const[x,w]=[110,414];box(m.metal,x,w,0,1.5,1.5,10);box(m.redS,x,w,8,9,2,11);box(m.white,x,w-1.1,13,7,.2,4)}
// okul, cami
bld(-345,458,-272,494,10,m.beige,m.beige);bld(-330,465,-290,482,13,m.beige2,m.beige);for(let y=2;y<10;y+=4)for(let x=-341;x<-274;x+=4)box(m.glass,x,457.9,y,2.2,.1,2);
bld(-418,396,-384,422,8,m.beige,m.beige);hip(-401,409,40,32,9,8);{const c=new THREE.Mesh(new THREE.CylinderGeometry(1.3,1.6,36,12),m.slab);c.position.set(-427,18,-404);c.castShadow=true;scene.add(c);const k=new THREE.Mesh(new THREE.ConeGeometry(1.5,9,12),m.dark);k.position.set(-427,40.5,-404);scene.add(k);box(m.slab,-427,404,25,4.2,4.2,.8)}
// arka plan yüksek bloklar
function tall(x,w,sx,sw,h,c=m.beige){box(c,x,w,0,sx*.6,sw,h);box(m.beige2,x,w,0,sx,sw*.55,h-3);box(m.slab,x,w-.2,0,sx*.25,sw,h+3);
 for(let f=1;f<h/3-1;f++){for(const s of[-1,1]){for(const k of[.36,.45])box(R()<.4?m.lit:m.glass,x+s*sx*k,w-sw*.275,f*3,1.6,.2,1.5);box(R()<.4?m.lit:m.glass,x+s*sx*.22,w-sw/2,f*3,2,.2,1.5);for(const k of[-.15,.15])box(m.glass,x+s*sx/2,w+sw*k,f*3,.2,1.8,1.5)}}}
tall(-65,500,44,28,88);tall(12,500,58,28,88,m.wall);tall(80,512,52,28,88);tall(-368,470,48,26,75);tall(-186,522,30,26,70,m.slab);tall(-232,545,34,26,75);tall(-140,570,30,26,70);tall(-300,590,40,26,75);tall(-400,620,40,26,75);tall(-60,640,44,26,88);tall(50,660,44,26,88);

/* ---------- Bizimevler tabelası ---------- */
{const c=document.createElement('canvas');c.width=1024;c.height=200;const g=c.getContext('2d');g.fillStyle='#43181f';g.fillRect(0,0,1024,200);g.fillStyle='#ffd21f';g.font='bold 165px Helvetica,Arial,sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('Bizimevler',512,105);
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;m.sign=new THREE.MeshStandardMaterial({map:t,emissive:'#fff',emissiveMap:t,emissiveIntensity:.25});
 for(const[w,ry]of[[144.6,0],[156.1,Math.PI]]){const p=new THREE.Mesh(new THREE.PlaneGeometry(20,4.2),m.sign);p.position.set(75,57,-w);p.rotation.y=ry;scene.add(p)}
 for(const w of[145,155.7])box(m.maroon,75,w,TH+4,20.6,.6,6.4);for(const x of[66,71,79,84]){box(m.maroon,x,145,TH,.5,.5,5);box(m.maroon,x,155.7,TH,.5,.5,5);box(m.pink,x,150.4,TH+9.6,.4,11,.4)}}


/* ---------- site girişleri: kemer + "Bizim Evler 1" tabelası, güvenlik kulübesi, araç bariyerleri, 3 turnike (misafir · sakin · çıkış) ---------- */
const KAPILAR=(()=>{const L=[];const merkez=[-100,290];
 for(const[i,t]of[[2,.15],[5,.86]]){const a=bound[i],b=bound[(i+1)%bound.length],dx=b[0]-a[0],dw=b[1]-a[1],l=Math.hypot(dx,dw),tx=dx/l,tw=dw/l;
  let nx=tw,nw=-tx;const gx=a[0]+dx*t,gw=a[1]+dw*t;if((merkez[0]-gx)*nx+(merkez[1]-gw)*nw<0){nx=-nx;nw=-nw}
  L.push({gx,gw,tx,tw,nx,nw,ang:Math.atan2(dw,dx),seg:i,t0:t*l})}return L})();
const KAPI_ACIK=[-11.5,15];   // duvarda bırakılan boşluk (kapı ekseni boyunca, m)
function yaziDoku(metin,gen,yuk,zemin,renk,font){const c=document.createElement('canvas');c.width=gen;c.height=yuk;const g=c.getContext('2d');g.fillStyle=zemin;g.fillRect(0,0,gen,yuk);g.fillStyle=renk;g.font=font;g.textAlign='center';g.textBaseline='middle';g.fillText(metin,gen/2,yuk/2+4);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t}
{const tabT=yaziDoku('Bizim Evler 1',1024,128,'#d4d8da','#d9a400','bold 92px Helvetica,Arial,sans-serif');
 const tabM=new THREE.MeshStandardMaterial({map:tabT,emissive:'#fff',emissiveMap:tabT,emissiveIntensity:.18,roughness:.7});
 const etM=Object.fromEntries(['MİSAFİR','SAKİN','ÇIKIŞ'].map(k=>{const t=yaziDoku(k,256,64,'#1d4f8f','#ffffff','bold 40px Helvetica,Arial,sans-serif');return[k,new THREE.MeshStandardMaterial({map:t,emissive:'#fff',emissiveMap:t,emissiveIntensity:.3})]}));
 const kulM=M('#f4f4f2'),kulCam=M('#6f8aa0',{roughness:.15,metalness:.3,emissive:'#ffe2a8',emissiveIntensity:0});m.kulubeCam=kulCam;
 for(const K of KAPILAR){
  const W=(u,v)=>[K.gx+u*K.tx+v*K.nx,K.gw+u*K.tw+v*K.nw];
  const B=(mat,u,v,y,su,sv,sy,dr=0)=>{const[x,w]=W(u,v);box(mat,x,w,y,su,sv,sy,K.ang+dr)};
  const Q=(u0,v0,u1,v1)=>[W(u0,v0),W(u1,v0),W(u1,v1),W(u0,v1)];
  const yuz=(mat,u,v,y,gen,yuk,disari)=>{const p=new THREE.Mesh(new THREE.PlaneGeometry(gen,yuk),mat);const[x,w]=W(u,v);p.position.set(x,y,-w);const ox=disari?-K.nx:K.nx,ow=disari?-K.nw:K.nw;p.rotation.y=Math.atan2(ox,-ow);scene.add(p)};
  // zemin: araç yolu (dış yoldan iç yola), yaya yolu, ada
  flat(Q(-7.2,-22,7.2,13),m.asph);flat(Q(-7.6,-1.2,7.6,1.2),m.road,false);
  flat(Q(9.2,-10,14.6,9),m.path);
  for(const v of[-6,-5.4,-4.8,-4.2,-3.6])flat(Q(-6.8,v,6.8,v+.3),m.line,false);   // dış yaya geçidi çizgileri
  flat(Q(-1.9,-6.5,1.9,5),m.curb);flat(Q(-1.5,-6.1,1.5,4.6),m.grass,false);
  towerBoxes.push((()=>{const P=[W(-12,-22),W(15,-22),W(15,14),W(-12,14)];const X=P.map(p=>p[0]),Y=P.map(p=>p[1]);return[Math.min(...X),Math.min(...Y),Math.max(...X),Math.max(...Y)]})());
  // kemer: iki ayak + tabelalı kiriş
  for(const u of[-9.4,8.4]){B(m.wallB,u,0,0,2.4,2.4,6.6);B(m.slab,u,0,6.4,2.7,2.7,.35)}
  B(m.wallB,-.5,0,6.6,22.6,1.7,2.6);B(m.slab,-.5,0,9.2,23,2.1,.35);
  yuz(tabM,-.5,-.87,7.9,19,2.2,true);yuz(tabM,-.5,.87,7.9,19,2.2,false);
  // güvenlik kulübesi (ada üstünde)
  B(kulM,0,-.2,.15,2.9,3.6,2.75);B(m.slab,0,-.2,2.9,3.7,4.4,.3);
  for(const v of[-2.02,1.62])B(kulCam,0,v,1.05,2.3,.08,1.3);for(const u of[-1.48,1.48])B(kulCam,u,-.2,1.05,.08,2.8,1.3);
  B(m.dark,0,-2.03,2.45,1.4,.06,.3);   // kapı üstü levha
  for(let k=-1;k<=1;k++)B(m.turf,k*.9,-5.2,.1,.8,1.6,.75);   // adanın ucundaki çalılar
  // araç bariyerleri: giriş (dış taraf) ve çıkış (iç taraf)
  for(const[u0,v,yon]of[[1.9,-3.2,1],[-1.9,2.8,-1]]){B(m.dark,u0+yon*.4,v,0,.7,.7,1.15);B(m.redS,u0+yon*.4,v,1.15,.75,.75,.12);
   for(let i=0;i<10;i++)B(i%2?m.white:m.redS,u0+yon*(.9+i*.52),v,.95,.52,.14,.14);B(m.metal,u0+yon*5.9,v,0,.12,.12,.9)}
  for(const u of[-7.6,7.6])for(const v of[-8,-6])B(m.redS,u,v,0,.35,.35,.95);   // kırmızı dikmeler
  // yaya girişi: kanopi + 3 turnike (misafir · sakin · çıkış)
  B(m.metal,10,-2.2,0,.18,.18,3.1);B(m.metal,14,-2.2,0,.18,.18,3.1);B(m.metal,10,2.2,0,.18,.18,3.1);B(m.metal,14,2.2,0,.18,.18,3.1);
  B(m.slab,12,0,3.1,5.4,5.6,.22);B(m.dark,12,-2.85,2.75,5.4,.1,.42);
  ['MİSAFİR','SAKİN','ÇIKIŞ'].forEach((ad,j)=>{const u=10.7+j*1.3;
   B(m.metal,u-.42,0,0,.18,1.4,1.0);B(m.rail,u-.42,0,1.0,.24,1.5,.08);   // turnike gövdesi
   B(m.rail,u+.08,0,.92,.8,.05,.05);B(m.rail,u+.08,-.18,.62,.8,.05,.05);  // kollar
   B(m.rail,u+.08,0,.78,.05,.05,.32);
   if(j<2)B(m.cglass,u+.62,0,0,.06,1.6,1.3);   // aralardaki cam paneller
   yuz(etM[ad],u,-2.92,2.75,1.15,.3,true)});
  B(m.cglass,9.65,0,0,.06,1.6,1.3);B(m.cglass,14.35,0,0,.06,1.6,1.3);
  // kapı lambaları
  for(const u of[-9.4,8.4])B(m.lamp,u,-1.3,5.8,.5,.2,.5);
 }}

/* ---------- çevre duvarı, bitki örtüsü ---------- */
const trees=[];const inPoly=(x,y,p)=>{let c=false;for(let i=0,j=p.length-1;i<p.length;j=i++)if((p[i][1]>y)!=(p[j][1]>y)&&x<(p[j][0]-p[i][0])*(y-p[i][1])/(p[j][1]-p[i][1])+p[i][0])c=!c;return c};
const free=(x,w)=>!hard.some(p=>inPoly(x,w,p))&&!towerBoxes.some(b=>x>b[0]-2&&x<b[2]+2&&w>b[1]-2&&w<b[3]+2);
const tree=(x,w,k,s)=>{if(free(x,w))trees.push([x,w,k,s])};
segs(bound,(a,b,l,ang,nx,nw,tx,tw)=>{const si=bound.indexOf(a),G=KAPILAR.filter(K=>K.seg===si).map(K=>[K.t0+KAPI_ACIK[0],K.t0+KAPI_ACIK[1]]);const acik=t=>G.some(g=>t>g[0]&&t<g[1]);
 const kes=[0];G.sort((x,y)=>x[0]-y[0]).forEach(g=>kes.push(g[0],g[1]));kes.push(l);for(let k=0;k<kes.length;k+=2){const t0=Math.max(0,kes[k]),t1=Math.min(l,kes[k+1]);if(t1-t0>.3)box(m.slab,a[0]+tx*(t0+t1)/2,a[1]+tw*(t0+t1)/2,0,t1-t0+.4,.35,1.1,ang)}
 for(let t=0;t<l;t+=3)if(!acik(t))box(m.slab,a[0]+tx*t,a[1]+tw*t,0,.55,.5,1.7,ang);
 for(let t=1;t<l;t+=2.1)if(!acik(t))trees.push([a[0]+tx*t+nx*rr(1,2.6),a[1]+tw*t+nw*rr(1,2.6),R()<.6?1:0,rr(.45,.85)])});
const hedge=(x0,w0,x1,w1,step,k,s)=>{const l=Math.hypot(x1-x0,w1-w0);for(let t=0;t<=l;t+=step)tree(x0+(x1-x0)*t/l+rr(-.3,.3),w0+(w1-w0)*t/l+rr(-.3,.3),k,s*rr(.8,1.15))};
const scatter=(p,n,k,s0=.5,s1=1)=>{const X=p.map(q=>q[0]),W=p.map(q=>q[1]);for(let i=0;i<n;i++){const x=rr(Math.min(...X),Math.max(...X)),w=rr(Math.min(...W),Math.max(...W));if(inPoly(x,w,p))tree(x,w,k??(R()<.35?1:0),rr(s0,s1))}};
for(const x of[-168,-165,-162])hedge(x,232,x,440,3.2,0,.55);
for(let w=198;w<227;w+=3.5)hedge(-165,w,-127,w,3.6,0,.42);
hedge(-173.5,194,-173.5,440,9,0,.6);hedge(-63,168,-63,425,11,0,.5);hedge(-69.5,170,-69.5,425,8,0,.5);
for(const x of[-125,-120.5])hedge(x,200,x,345,3,0,.55);hedge(-159,229.5,-125,229.5,2.2,1,.4);hedge(-159,276,-125,276,2.2,1,.45);hedge(-160,369,-124,369,2.2,1,.5);hedge(-160,416,-124,416,2,1,.5);
for(const w of[108,111,114])hedge(17,w,38,w,2.6,1,.45);for(const x of[17.5,34,36.5])hedge(x,106,x,146,3.2,1,.5);hedge(18,144.5,38,144.5,2.4,1,.5);
hedge(43,112,78,138,2.5,0,.4);scatter([[42,108],[52,112],[83,138],[62,138],[58,128],[42,128]],30,0,.3,.6);
for(const x of[-3.5,0])hedge(x,165,x,400,4,1,.5);hedge(25,166,25,400,5,0,.5);hedge(31,164,31,400,4,0,.45);
scatter(rect(-56,168,-25,192),60,0,.3,.6);scatter(ell(-43,202,17,17),70,0,.25,.5);scatter(rect(-62,168,-25,425),130,null,.4,1);
for(const c of[[-32,344],[-32,275],[-34,330]])scatter(ell(...c,8,9),40,1,.6,1.1);scatter(rect(-45,395,-22,418),50,1,.5,1);
scatter(rect(-165,345,-122,368),40,null);scatter(rect(-160,278,-122,342),50,0,.3,.7);scatter(rect(-105,235,-70,280),25);scatter(rect(-105,322,-70,350),20);scatter(rect(-210,200,-174,440),90);scatter(rect(-285,225,-232,440),140);scatter([[-310,268],[-336,318],[-320,385],[-285,395],[-285,262]],90);
scatter(rect(48,206,100,256),70,null,.4,.9);scatter(rect(48,306,80,326),80,1,.4,.8);scatter(rect(48,387,82,405),45,1,.5,.9);scatter(rect(84,285,118,375),120,1,.4,.8);scatter(rect(-118,405,-70,426),45);scatter(rect(78,160,94,200),30);
scatter(rect(-30,104,-6,112),6,0,.4,.6);scatter([[-68,125],[-45,115],[-45,127]],25,1,.5,.9);hedge(-52,117,-30,108,2,1,.5);
hedge(-66,151.5,-32,149,2.2,1,.45);
for(let i=0;i<260;i++){const x=rr(-560,380),w=rr(465,900);if(free(x,w))tree(x,w,R()<.4?1:0,rr(.6,1.3))}
hedge(124,400,146,315,3,0,.6);hedge(146,315,205,258,3.4,0,.5);hedge(-85,446,62,434,3,0,.7);hedge(-250,460,-90,462,4,0,.8);
{const o=new THREE.Object3D(),col=new THREE.Color();
 const ico=new THREE.IcosahedronGeometry(1,1);{const p=ico.attributes.position,v=new THREE.Vector3();for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);const n=1+.14*Math.sin(v.x*7+v.y*5)*Math.cos(v.z*6+v.y*4);p.setXYZ(i,v.x*n,v.y*n,v.z*n)}ico.computeVertexNormals()}
 for(let i=trees.length-1;i>=0;i--){const t=trees[i];if(t[0]>-123&&t[0]<-117&&t[1]>199.5&&t[1]<221.8)trees.splice(i,1)} // EV şarj üniteleri görünsün
 const leaf=M('#fff',{roughness:1,flatShading:true}),A=trees.filter(t=>!t[2]),B=trees.filter(t=>t[2]);
 const ins=(g,mat,n)=>{const i=new THREE.InstancedMesh(g,mat,n);i.castShadow=i.receiveShadow=true;i.frustumCulled=false;scene.add(i);return i};
 const tr=ins(new THREE.CylinderGeometry(.16,.26,1,6),m.trunk,trees.length);trees.forEach((t,i)=>{o.position.set(t[0],t[3]*1.2,-t[1]);o.scale.set(t[3]*1.3,t[3]*2.4,t[3]*1.3);o.rotation.set(0,0,0);o.updateMatrix();tr.setMatrixAt(i,o.matrix)});
 const c1=ins(ico,leaf,A.length*3);A.forEach((t,i)=>{for(let k=0;k<3;k++){const s=t[3]*[2.1,1.5,1.4][k],an=R()*6.3;o.position.set(t[0]+(k?Math.cos(an)*t[3]*1.2:0),t[3]*[4,3.5,4.9][k],-t[1]+(k?Math.sin(an)*t[3]*1.2:0));o.scale.set(s,s*.9,s);o.rotation.set(0,R()*6,0);o.updateMatrix();c1.setMatrixAt(i*3+k,o.matrix);c1.setColorAt(i*3+k,col.setHSL(.25+R()*.05,.45+R()*.15,.1+R()*.07))}});
 const cone=new THREE.ConeGeometry(1,1,8),c2=ins(cone,leaf,B.length*2);B.forEach((t,i)=>{for(let k=0;k<2;k++){o.position.set(t[0],t[3]*(k?6:3.4),-t[1]);const s=t[3]*(k?1.25:1.8);o.scale.set(s,t[3]*(k?4:5),s);o.rotation.set(0,R()*3,0);o.updateMatrix();c2.setMatrixAt(i*2+k,o.matrix);c2.setColorAt(i*2+k,col.setHSL(.3+R()*.05,.4,.07+R()*.05))}})}

/* ---------- arabalar, oyun alanı, lambalar ---------- */
const cc=['#f3f3f3','#e8e8ea','#22252b','#8b9096','#a3161f','#2a3560','#c8ccd0'].map(c=>M(c,{roughness:.35,metalness:.3}));
function car(x,w,ry){const c=cc[R()*cc.length|0],u=(dx,y,sx,sw,sy,mat,dw=0)=>box(mat,x+Math.cos(ry)*dx-Math.sin(ry)*dw,w+Math.sin(ry)*dx+Math.cos(ry)*dw,y,sx,sw,sy,ry);u(0,.35,4.2,1.8,.65,c);u(-.2,1,2.3,1.6,.5,m.cglass);u(-.2,1.45,1.9,1.5,.1,c);for(const d of[-1.35,1.35])u(d,0,.65,1.84,.62,m.tyre)}
const lot=(x,w0,w1,n,ry,p)=>{for(let i=0;i<n;i++){const w=w0+(w1-w0)*(i+.5)/n;if(R()<p){if(x===-115&&w>199&&w<221)R();else car(x,w,ry)}}}; // C3–C4 önü: EV şarj yerleri boş kalır
lot(58,166,204,13,0,.75);lot(74,166,204,13,0,.65);lot(51,252,303,17,0,.7);lot(-21.6,180,280,30,0,.3);lot(-21.6,322,398,24,0,.6);lot(50,354,384,10,0,.7);lot(59,354,384,10,0,.4);lot(97,338,366,9,0,.6);lot(-115,170,340,50,0,.15);lot(-226,232,434,60,0,.3);lot(85,203,228,8,0,.6);
for(let i=0;i<12;i++)if(R()<.55)car(-59+i*2.8,165.3-i*.1,Math.PI/2);car(-33,158,0);car(-35,123,1.57);car(-38,140,1.57);car(40,230,1.57);car(43,290,1.57);
for(let w=164;w<205;w+=2.95){flat(rect(55.2,w,60.5,w+.12),m.line,false);flat(rect(71.5,w,76.8,w+.12),m.line,false)}
{const x=-43,w=202;for(const[a,b,c]of[[-3,2,m.redS],[0,3,m.yellow],[3,0,m.maroon]]){for(const i of[-.8,.8])for(const j of[-.8,.8])box(m.metal,x+a+i,w+b+j,0,.15,.15,2.6);box(c,x+a,w+b,1.4,1.9,1.9,.15);box(c,x+a,w+b,2.6,2.2,2.2,.3)}box(m.redS,x-1.5,w+2.5,1.2,2,.8,.15);for(const a of[-6,-2])box(m.metal,x+a,w-5,0,.15,.15,2.5);box(m.metal,x-4,w-5,2.5,4,.15,.15)}
const LMP=[],lamp=(x,w)=>{box(m.metal,x,w,0,.12,.12,4);box(m.lamp,x,w,4,.5,.5,.4);LMP.push([x,w])};
for(let w=175;w<425;w+=14){lamp(-63.4,w);lamp(-168.4,w+6);lamp(32.3,w)}for(let w=170;w<405;w+=18)lamp(-5.5,w);
for(const[x,w]of P([1120,470],[1030,600],[1150,590],[1160,320],[1230,290],[980,640],[1120,700],[1110,400]))lamp(x,w);
for(const[x,w]of P([1080,445],[1110,335],[1185,232],[970,660]))pergola(x,w);
flush();
/* gece sokak lambalarının yere düşen ışığı */
const lambaHavuz=new THREE.InstancedMesh(new THREE.PlaneGeometry(11,11).rotateX(-Math.PI/2),isikMat('#ffcf86'),LMP.length);
{const o=new THREE.Object3D();LMP.forEach(([x,w],i)=>{o.position.set(x,.14,-w);o.updateMatrix();lambaHavuz.setMatrixAt(i,o.matrix)})}
lambaHavuz.renderOrder=4;lambaHavuz.visible=false;scene.add(lambaHavuz);

/* ---------- hareketli araçlar ---------- */
const route=new THREE.CatmullRomCurve3([[190,900],[160,650],[138,520],[131,440],[134,385],[152,325],[210,265],[420,120],[800,-80]].map(p=>new THREE.Vector3(p[0],0,-p[1])),false,'centripetal');
const movers=Array.from({length:14},(_,i)=>{const g=new THREE.Group(),c=cc[i%cc.length];const b=new THREE.Mesh(cube,c);b.scale.set(1.8,.8,4.3);b.position.y=.7;const t=new THREE.Mesh(cube,m.cglass);t.scale.set(1.6,.6,2.3);t.position.y=1.35;g.add(b,t);scene.add(g);return{g,t:i/14,d:i%2?1:-1}});

/* ---------- ışık, gökyüzü, saat ---------- */
const sun=new THREE.DirectionalLight('#fff',3);sun.castShadow=true;sun.shadow.mapSize.set(KUCUK?2048:4096,KUCUK?2048:4096);sun.shadow.bias=-.0004;sun.shadow.normalBias=.35;Object.assign(sun.shadow.camera,{left:-290,right:290,top:290,bottom:-290,near:50,far:1300});scene.add(sun,sun.target);sun.target.position.set(-100,0,-290);
const hemi=new THREE.HemisphereLight('#dcecff','#73805a',1.5);scene.add(hemi);
const skyM=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:{a:{value:new THREE.Color()},b:{value:new THREE.Color()}},vertexShader:'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec3 p;uniform vec3 a,b;void main(){float h=clamp(normalize(p).y*2.,0.,1.);gl_FragColor=vec4(mix(b,a,sqrt(h)),1.);\n#include <colorspace_fragment>\n}'});
const sky=new THREE.Mesh(new THREE.SphereGeometry(2600,32,16),skyM);sky.renderOrder=-2000;scene.add(sky);
const mix=(a,b,t)=>new THREE.Color(a).lerp(new THREE.Color(b),t),clamp=x=>Math.min(1,Math.max(0,x));

/* 🌍 Gerçek gökyüzü: güneş ve ay sitenin konumuna (41.06 K, 28.70 D) ve bugünün tarihine göre; gece ay evresi ve yıldızlar */
const ENL=41.062*Math.PI/180,BOY=28.7037,RD=Math.PI/180;
function gokKonum(ms,lamEk){const n=ms/864e5+2440587.5-2451545,g=(357.528+.9856003*n)*RD,L=280.46+.9856474*n;
 const lam=(L+1.915*Math.sin(g)+.02*Math.sin(2*g)+(lamEk||0))*RD,eps=23.439*RD,dec=Math.asin(Math.sin(eps)*Math.sin(lam)),ra=Math.atan2(Math.cos(eps)*Math.sin(lam),Math.cos(lam));
 const H=(((18.697374558+24.06570982441908*n)%24)*15+BOY)*RD-ra,el=Math.asin(Math.sin(ENL)*Math.sin(dec)+Math.cos(ENL)*Math.cos(dec)*Math.cos(H));
 const az=Math.atan2(-Math.sin(H),Math.tan(dec)*Math.cos(ENL)-Math.sin(ENL)*Math.cos(H));return{el:el/RD,az:(az/RD+360)%360}}
const gunMs=h=>{const t=new Date(Date.now()+3*36e5);return Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),t.getUTCDate())+(h-3)*36e5};
const AZ_KAY=-25-gokKonum(Date.UTC(2026,2,20,10)).az; // 13:00 gölgesi fotoğraftaki yöne düşsün (eski ayar korunur)
const AY_REF=Date.UTC(2000,0,6,18,14),ayEvre=ms=>(((ms-AY_REF)/864e5/29.530588853)%1+1)%1;
const AY_AD=p=>p<.03||p>.97?'Yeni Ay':p<.22?'Hilal':p<.28?'İlk Dördün':p<.47?'Şişkin Ay':p<.53?'Dolunay':p<.72?'Şişkin Ay':p<.78?'Son Dördün':'Hilal';
const gokVek=(k,r)=>{const e=Math.max(-90,k.el)*RD,a=(k.az+AZ_KAY)*RD;return new THREE.Vector3(Math.cos(e)*Math.cos(a)*r,Math.sin(e)*r,-Math.cos(e)*Math.sin(a)*r)};
const YILDIZ=(()=>{const N=1700,p=new Float32Array(N*3),c=new Float32Array(N*3);let sd=7;const R=()=>(sd=(sd*16807)%2147483647)/2147483647;
 for(let i=0;i<N;i++){const u=R(),v=Math.pow(R(),.75),th=u*Math.PI*2,y=.04+v*.96,q=Math.sqrt(1-y*y);p.set([Math.cos(th)*q*2350,y*2350,Math.sin(th)*q*2350],i*3);const b=.45+R()*.55,t=R();c.set([b*(t<.15?.8:1),b*(t<.15?.88:t>.9?.9:1),b*(t>.9?.78:1)],i*3)}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(p,3));g.setAttribute('color',new THREE.BufferAttribute(c,3));
 const pt=new THREE.Points(g,new THREE.PointsMaterial({size:2.2,sizeAttenuation:false,vertexColors:true,transparent:true,opacity:0,depthWrite:false,fog:false}));pt.renderOrder=-1999;pt.frustumCulled=false;scene.add(pt);return pt})();
function ayDoku(p){const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d'),C=128,r=96;
 const h=g.createRadialGradient(C,C,r*.9,C,C,128);h.addColorStop(0,'rgba(200,215,255,.22)');h.addColorStop(1,'rgba(200,215,255,0)');g.fillStyle=h;g.fillRect(0,0,256,256);
 g.fillStyle='rgba(28,36,60,.94)';g.beginPath();g.arc(C,C,r,0,Math.PI*2);g.fill();
 const k=Math.cos(2*Math.PI*p),buy=p<.5;g.save();g.beginPath();
 if(buy){g.arc(C,C,r,-Math.PI/2,Math.PI/2,false);g.ellipse(C,C,r*Math.abs(k),r,0,Math.PI/2,-Math.PI/2,k>0)}else{g.arc(C,C,r,-Math.PI/2,Math.PI/2,true);g.ellipse(C,C,r*Math.abs(k),r,0,Math.PI/2,-Math.PI/2,k<0)}
 g.closePath();const yz=g.createRadialGradient(C-20,C-25,10,C,C,r);yz.addColorStop(0,'#fffdf2');yz.addColorStop(1,'#d9dccf');g.fillStyle=yz;g.fill();g.clip();
 g.fillStyle='rgba(120,120,110,.22)';[[-30,-20,18],[22,-35,12],[10,20,22],[-25,35,10],[40,10,9],[-45,5,7]].forEach(([x,y,R])=>{g.beginPath();g.arc(C+x,C+y,R,0,Math.PI*2);g.fill()});g.restore();
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t}
const AY={evre:-1,sp:new THREE.Sprite(new THREE.SpriteMaterial({transparent:true,depthWrite:false,fog:false})),k:{el:-10,az:0},il:0};AY.sp.scale.setScalar(210);AY.sp.renderOrder=-1998;scene.add(AY.sp);
function gokUygula(h,night){const ms=gunMs(h),sn=gokKonum(ms),p=ayEvre(ms);
 if(Math.abs(p-AY.evre)>.01){AY.evre=p;if(AY.sp.material.map)AY.sp.material.map.dispose();AY.sp.material.map=ayDoku(p);AY.sp.material.needsUpdate=true}
 AY.k=gokKonum(ms,p*360);AY.il=(1-Math.cos(2*Math.PI*p))/2;AY.sp.position.copy(gokVek(AY.k,2250));
 const o=HV_BULUT[HV.tur||'acik']||0;AY.sp.visible=AY.k.el>-2&&night>.15;AY.sp.material.opacity=Math.min(1,night*1.3)*(1-o*.9);
 YILDIZ.material.opacity=Math.pow(clamp((night-.35)/.65),1.5)*Math.pow(1-o,2)*.95;YILDIZ.visible=YILDIZ.material.opacity>.01;
 return sn}
function gunesSaat(){const t=[];let on=null;for(let m=0;m<=1440;m+=4){const e=gokKonum(gunMs(m/60)).el>-.833;if(on!==null&&e!==on)t.push(m);on=e}const f=m=>m==null?'—':String(m/60|0).padStart(2,'0')+':'+String(m%60).padStart(2,'0');return[f(t[0]),f(t[1])]}
const gk=document.getElementById('gk');let gkGun='';
function gkYaz(){if(!gk)return;const g=new Date(Date.now()+3*36e5).toISOString().slice(0,10)+'|'+Math.round(AY.evre*100);if(g===gkGun)return;gkGun=g;const[d,b]=gunesSaat();
 gk.textContent=`🌅 ${d} · 🌇 ${b} · ${AY.evre<.5?'🌒':'🌘'} ${AY_AD(AY.evre)} %${Math.round(AY.il*100)}`;gk.title='Bugün gün doğumu, gün batımı ve ay evresi (sitenin konumuna göre)'}
function setTime(h){
 const sn=gokKonum(gunMs(h)),e=sn.el,night=1-clamp((e+6)/14),gold=(1-clamp((e-4)/22))*(1-night);
 const isk=night>.5&&AY.k.el>5?{el:AY.k.el,az:AY.k.az}:{el:e,az:sn.az};
 const el=Math.max(8,Math.min(55,isk.el))*RD,az=(isk.az+AZ_KAY)*RD; // gerçek güneş (gece ay) yönü
 sun.position.set(-100+Math.cos(el)*Math.cos(az)*650,Math.sin(el)*650,-290-Math.cos(el)*Math.sin(az)*650);
 sun.color.copy(mix(mix('#fff5e6','#ff9a50',gold),'#7f95d8',night));sun.intensity=3*(1-night)*(1-gold*.35)+night*(.75+.6*(AY.k.el>5?AY.il:0));
 hemi.intensity=1.35*(1-night)+.75*night;hemi.color.copy(mix('#dcecff','#5d78b8',night));
 skyM.uniforms.a.value.copy(mix('#5b9fda','#070d20',night));skyM.uniforms.b.value.copy(mix(mix('#cfe2ee','#f3b98a',gold),'#26365c',night));scene.fog.color.copy(skyM.uniforms.b.value);
 m.lit.emissiveIntensity=night*1.4+gold*.15;m.lamp.emissiveIntensity=night*3;if(m.kulubeCam)m.kulubeCam.emissiveIntensity=night*1.6;m.sign.emissiveIntensity=.2+night*.9;flatMat.get(m.water).emissiveIntensity=.2+night*.6;renderer.toneMappingExposure=1.02;
 NIGHT=night;document.body.classList.toggle('gece',night>.45);lambaHavuz.material.opacity=night*.5;lambaHavuz.visible=night>.03;for(const id in SAHA)SAHA[id].kirp=1;
 havaIsik(night);gokUygula(h,night);gkYaz();
 renderer.shadowMap.needsUpdate=true;const t=Math.round(h*60);so.value=String(t/60|0).padStart(2,'0')+':'+String(t%60).padStart(2,'0')}

/* ---------- görünümler ---------- */
const $=id=>document.getElementById(id),so=$('so'),saat=$('saat'),kars=$('kars'),foto=$('foto'),ip=$('ipucu');
const V=(x,y,w)=>new THREE.Vector3(x,y,-w);
let mode='orbit',anim=null,fotoMode=false;
const fotoQ=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(rt.x,-dn.x,-st.x),new THREE.Vector3(-rt.y,dn.y,st.y),new THREE.Vector3(-rt.z,dn.z,st.z)));
const views={genel:[V(190,200,-20),V(-85,0,275)],kus:[V(-110,640,235),V(-110,0,260)],park:[V(-62,26,120),V(-42,2,235)]};
const tips={orbit:'Sürükle: döndür · Tekerlek: yakınlaş · Sağ tık: kaydır',foto:'Fotoğrafın çekildiği açı',yuru:'W A S D / ok tuşları: yürü · Sürükle: bak · Esc: çık',tur:'Otomatik tur · çıkmak için sürükle'};
function setMode(n){mode=n;fotoMode=false;kars.value=0;foto.style.opacity=0;controls.enabled=n!=='yuru'&&n!=='foto';$('tur').classList.toggle('on',n=='tur');$('yuru').classList.toggle('on',n=='yuru');ip.textContent=tips[n];camera.near=n=='yuru'?.2:2;resize()}
function go(n){anim=null;if(n=='foto'){setMode('foto');fotoMode=true;camera.position.set(0,H,0);camera.quaternion.copy(fotoQ);resize();return}
 if(mode=='foto')leaveFoto();if(mode=='yuru')controls.target.copy(camera.position).add(tmp.set(Math.sin(yaw)*20,0,-Math.cos(yaw)*20));
 setMode('orbit');anim={t:0,p0:camera.position.clone(),t0:controls.target.clone(),p1:views[n][0],t1:views[n][1]}}
function leaveFoto(){const d=new THREE.Vector3();camera.getWorldDirection(d);controls.target.copy(camera.position).addScaledVector(d,-camera.position.y/d.y);setMode('orbit');controls.update()}
function resize(){const w=innerWidth,h=innerHeight,a=w/h;renderer.setSize(w,h);camera.aspect=a;
 const base=2*Math.atan(622/F)*180/Math.PI;camera.fov=mode=='yuru'?65:fotoMode&&a<2000/1244?2*Math.atan(1000/F/a)*180/Math.PI:fotoMode?base:a<1?60:45;camera.updateProjectionMatrix()}
addEventListener('resize',resize);
document.querySelectorAll('[data-v]').forEach(b=>b.onclick=()=>go(b.dataset.v));
$('tur').onclick=()=>{if(mode=='tur')return setMode('orbit');anim=null;setMode('tur');controls.target.copy(V(-85,10,285));tourA=Math.atan2(camera.position.z+285,camera.position.x+85)};
$('yuru').onclick=()=>{if(mode=='yuru')return exitWalk();anim=null;setMode('yuru');camera.position.copy(V(-66,1.7,172));yaw=0;pit=.12};
const exitWalk=()=>go('park');
let tourA=0,yaw=0,pit=0,drag=null;const keys={};
addEventListener('keydown',e=>{keys[e.code]=1;if(e.code=='Escape'&&mode=='yuru')exitWalk();if(mode=='yuru'&&e.code.startsWith('Arrow'))e.preventDefault()});addEventListener('keyup',e=>keys[e.code]=0);addEventListener('blur',()=>{for(const k in keys)keys[k]=0});
const el=renderer.domElement;
el.addEventListener('pointerdown',e=>{anim=null;document.activeElement?.blur?.();if(mode=='foto')leaveFoto();if(mode=='tur')setMode('orbit');drag=[e.clientX,e.clientY]},true);
el.addEventListener('wheel',()=>{anim=null;if(mode=='foto')leaveFoto();if(mode=='tur')setMode('orbit')},{capture:true,passive:true});
addEventListener('pointermove',e=>{if(drag&&mode=='yuru'){yaw+=(drag[0]-e.clientX)*.004;pit=Math.max(-1.2,Math.min(1.3,pit+(e.clientY-drag[1])*.004));drag=[e.clientX,e.clientY]}});addEventListener('pointerup',()=>drag=null);addEventListener('pointercancel',()=>drag=null);
saat.oninput=()=>setTime(+saat.value);
kars.oninput=()=>{const v=kars.value;if(mode!='foto')go('foto');kars.value=v;foto.style.opacity=v};
/* ---------- bloklar: 2D haritadaki adlar, arıza durumu ---------- */
const VARS={A1:[891,76],A2:[958,220],A3:[1019,383],A4:[649,407],A5:[746,251],A6:[755,91],A7:[752,152],B2:[749,38],B3:[170,154],B4:[259,80],B5:[333,52],B6:[381,17],C1:[493,111],C2:[510,81],C3:[419,219],C4:[437,183],D1:[103,33],D2:[159,31],D3:[54,90],D4:[111,91],F1:[578,17],F2:[553,41]};
const fotoPx=(x,w,h)=>{const q=new THREE.Vector3().addScaledVector(rt,x).addScaledVector(st,w).addScaledVector(dn,H-h);return[(q.x/q.z*F+CX)*1063/2000,(q.y/q.z*F+CY)*1063/2000]};
const ANK=[];KULE.forEach((k,ki)=>{if(Math.max(k.W,k.D)<=35)ANK.push({ki,x:k.x,w:k.w});else if(k.D>k.W)ANK.push({ki,x:k.x,w:k.w-k.D/4},{ki,x:k.x,w:k.w+k.D/4});else ANK.push({ki,x:k.x-k.W/4,w:k.w},{ki,x:k.x+k.W/4,w:k.w})});
ANK.forEach(a=>a.px=fotoPx(a.x,a.w,TH));
let BLOK={},ET={},DURUM={},sonKonum='';
/* Kapı etiketleri: blok etiketlerinden ayrı katmanda (onlar yenilenince silinmesin); turda ve her açıda uzaktan görünür, tıklayınca kapıya yakınlaşır */
const KET=(()=>{const k=document.createElement('div');k.id='ketk';document.body.append(k);return KAPILAR.map((K,i)=>{const d=document.createElement('div');d.className='et kapi';d.innerHTML='<b>🛡️ Giriş '+(i+1)+'</b>';d.title='Site girişi · güvenlik kulübesi';d.onclick=()=>{try{M3h.kapi(i)}catch(e){}};k.append(d);return{d,p:V(K.gx,15,K.gw)}})})();
{const k=document.createElement('div');k.id='setk';document.body.append(k);for(const id in SAHA){const d=document.createElement('div');d.className='et saha';d.hidden=true;d.style.display='none';d.innerHTML='<b>💡 '+SAHA[id].ad+' açık</b>';d.title='Yakından bak';d.onclick=()=>{try{M3h.sahaBak(id)}catch(e){}};k.append(d);SAHA[id].et=d}}
const etk=$('etk'),ust=(f,...a)=>{try{if(parent!==window&&parent[f])parent[f](...a)}catch(e){}};
function ata(konum){const P=[];for(const id in konum){const c=konum[id];if(c)ANK.forEach((a,ai)=>P.push([Math.hypot(a.px[0]-c[0],a.px[1]-c[1]),id,ai]))}
 P.sort((p,q)=>p[0]-q[0]);const kul=new Set(),o={};for(const[,id,ai]of P){if(o[id]!=null||kul.has(ai))continue;o[id]=ai;kul.add(ai)}BLOK=o;
 etk.innerHTML='';ET={};for(const id of Object.keys(o).sort()){const a=ANK[o[id]],d=document.createElement('div');d.className='et';d.dataset.blok=id;d.innerHTML='<i hidden></i><b></b>';d.querySelector('b').textContent=id;etk.append(d);ET[id]={d,p:V(a.x,TH+6,a.w),i:d.querySelector('i')}}
 durumUygula()}
const KR={bad:0xffd0cb,warn:0xffe3b8,ok:0xd5f0de},SIRA={ok:1,warn:2,bad:3};
function durumUygula(){const kd={};for(const id in ET){const o=ET[id],s=DURUM[id];if(!s){o.i.hidden=true;continue}
  o.i.hidden=false;o.i.className=s.d;o.i.textContent=s.d=='ok'?'✓':s.n;const ki=ANK[BLOK[id]].ki;if(!kd[ki]||SIRA[s.d]>SIRA[kd[ki]])kd[ki]=s.d}
 KULE.forEach((k,ki)=>{const d=kd[ki];k.me.material.color.setHex(k.renk);   // bina kendi renginde kalır; yalnız tepesi durumu gösterir
  if(d&&!k.tac){const f=1.018,P=k.pts.map(p=>[k.x+(p[0]-k.x)*f,k.w+(p[1]-k.w)*f]);k.tacM=M('#ffffff',{emissive:'#ffffff',emissiveIntensity:.45,roughness:.5});k.tac=extr(P,TH-2.4,2.9,k.tacM);k.tac.castShadow=false}
  if(k.tac){k.tac.visible=!!d;if(d){k.tacM.color.setHex(TR[d]);k.tacM.emissive.setHex(TR[d])}}})}
const TR={bad:0xef4444,warn:0xf59e0b,ok:0x22c55e};
etk.addEventListener('click',e=>{const t=e.target.closest('.et');if(t)ust('g3BlokTik',t.dataset.blok)});
let IS={};
const isaret=list=>{const yeni={};for(const o of list||[]){let e=IS[o.k];delete IS[o.k];if(!e){const d=document.createElement('div');etk.append(d);e={d,html:null}}
  e.d.className='is '+(o.konum||'')+' '+(o.cls||'');if(e.html!==o.html){e.d.innerHTML=o.html;e.html=o.html}
  if(o.blok){const ai=BLOK[o.blok];if(ai==null){e.d.remove();continue}const a=ANK[ai];e.p=V(a.x,TH+6,a.w)}else{const[x,w]=px(o.x*2000/1063,o.y*2000/1063);e.p=V(x,o.h??1,w)}
  e.k=o.konum||'';yeni[o.k]=e}
 for(const k in IS)IS[k].d.remove();IS=yeni};
window.M3={isaret,veri(v){v=v||{};if(v.konum){const j=JSON.stringify(v.konum);if(j!==sonKonum){sonKonum=j;ata(v.konum)}}DURUM=v.durum||{};durumUygula()}};
ata(VARS);
{const ray=new THREE.Raycaster(),nd=new THREE.Vector2();let bas=null;
 renderer.domElement.addEventListener('pointerdown',e=>{bas={x:e.clientX,y:e.clientY,t:performance.now()}});
 renderer.domElement.addEventListener('pointerup',e=>{if(!bas||Math.hypot(e.clientX-bas.x,e.clientY-bas.y)>8||performance.now()-bas.t>700)return;bas=null;
  nd.set(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);ray.setFromCamera(nd,camera);const h=ray.intersectObjects(KULE.map(k=>k.me),false)[0];
  if(!h)return ust('blokDetayKapat');const ki=KULE.findIndex(k=>k.me===h.object);let en=null,ed=1e9;
  for(const id in BLOK){const a=ANK[BLOK[id]];if(a.ki!==ki)continue;const d=Math.hypot(a.x-h.point.x,a.w+h.point.z);if(d<ed){ed=d;en=id}}
  if(en)ust('g3BlokTik',en)})}

const clock=new THREE.Clock(),tmp=new THREE.Vector3();
/* ---------- hava durumu: Open-Meteo'dan anlık hava → güneş, bulut, yağmur, kar, sis, fırtına ---------- */
const HV={tur:null,canli:null,manuel:null,mm:0,ruz:0,yon:0,sicak:null,kod:null,flas:0,sonrakiFlas:8};
const HV_AD={acik:['☀️','Güneşli'],parcali:['⛅','Parçalı bulutlu'],kapali:['☁️','Kapalı'],sis:['🌫️','Sisli'],yagmur:['🌧️','Yağmurlu'],kar:['❄️','Karlı'],firtina:['⛈️','Fırtına']};
const HV_SIRA=[null,'acik','yagmur','kar','sis','firtina'];
const HV_BULUT={acik:0,parcali:.3,kapali:.7,sis:.75,yagmur:.8,kar:.72,firtina:.92};
function havaTur(k,bulut){if(k==null)return null;if(k>=95)return'firtina';if((k>=71&&k<=77)||k==85||k==86)return'kar';if((k>=51&&k<=67)||(k>=80&&k<=82))return'yagmur';if(k==45||k==48)return'sis';if(k==3)return'kapali';if(k==2||(k==1&&bulut>40))return'parcali';return'acik'}
const HV_MAT=['grass','field','park','roof'].map(k=>m[k]).filter(Boolean),HV_ISLAK=['road','asph','path'].map(k=>m[k]).filter(Boolean);
const hvKopya=x=>[x,flatMat&&flatMat.get?flatMat.get(x):null].filter(Boolean);
const HV_ILK=new Map();[...HV_MAT,...HV_ISLAK].forEach(x=>hvKopya(x).forEach(y=>HV_ILK.set(y,{r:y.roughness,c:y.color.clone(),e:y.emissive.clone(),ei:y.emissiveIntensity})));
function havaIsik(night){
 const t=HV.tur||'acik',o=HV_BULUT[t]||0,gri=c=>{const h={};c.getHSL(h);c.setHSL(h.h,h.s*(1-o*.85),h.l*(1-o*.22))};
 sun.intensity*=1-o*.88;hemi.intensity*=1-o*.12;gri(hemi.color);gri(skyM.uniforms.a.value);gri(skyM.uniforms.b.value);scene.fog.color.copy(skyM.uniforms.b.value);
 const f={sis:[90,760],yagmur:[260,1150],firtina:[200,900],kar:[180,950],kapali:[600,1700]}[t]||[700,1900];scene.fog.near=f[0];scene.fog.far=f[1];
 HV_ILK.forEach((v,x)=>{x.roughness=v.r;x.color.copy(v.c);x.emissive.copy(v.e);x.emissiveIntensity=v.ei});
 if(t=='kar')HV_MAT.forEach(x=>hvKopya(x).forEach(y=>{y.emissive.set('#e9eef5');y.emissiveIntensity=.62*(1-night*.7)+.08}));
 if(t=='yagmur'||t=='firtina')HV_ISLAK.forEach(x=>hvKopya(x).forEach(y=>{y.roughness=.38;y.color.multiplyScalar(.78)}));
}
/* yağış parçacıkları: kameranın baktığı yerin çevresinde 640×280 m kutu */
const YR=320,YH=280,YN=KUCUK?2600:7000;
const yg=new THREE.BufferGeometry(),yp=new Float32Array(YN*6),ytaban=new Float32Array(YN*3);
for(let i=0;i<YN;i++){ytaban[i*3]=(Math.random()*2-1)*YR;ytaban[i*3+1]=Math.random()*YH;ytaban[i*3+2]=(Math.random()*2-1)*YR}
yg.setAttribute('position',new THREE.BufferAttribute(yp,3));
const yagmurC=new THREE.LineSegments(yg,new THREE.LineBasicMaterial({color:'#c9d6e6',transparent:true,opacity:.7,fog:true}));
const kg=new THREE.BufferGeometry(),kp=new Float32Array(YN*3);kg.setAttribute('position',new THREE.BufferAttribute(kp,3));
const karC=new THREE.Points(kg,new THREE.PointsMaterial({color:'#ffffff',size:1.5,sizeAttenuation:true,transparent:true,opacity:.95,depthWrite:false}));
yagmurC.frustumCulled=karC.frustumCulled=false;yagmurC.visible=karC.visible=false;scene.add(yagmurC,karC);
const hvMerkez=new THREE.Vector3(),hvYon=new THREE.Vector3();let hvZaman=0;
function havaKare(dt){
 const t=HV.tur,yag=t=='yagmur'||t=='firtina',kar=t=='kar';yagmurC.visible=yag;karC.visible=kar;
 if(t=='firtina'){HV.sonrakiFlas-=dt;if(HV.sonrakiFlas<=0){HV.flas=.32;HV.sonrakiFlas=6+Math.random()*12}}
 if(HV.flas>0){HV.flas-=dt;const k=HV.flas>.2||(HV.flas<.12&&HV.flas>.06)?1:0;hemi.intensity=HV.hemiBaz+(k?3.2:0)}else if(HV.hemiBaz!=null&&hemi.intensity!==HV.hemiBaz)hemi.intensity=HV.hemiBaz;
 if(!yag&&!kar)return;hvZaman+=dt;
 camera.getWorldDirection(hvYon);hvYon.y=0;hvYon.normalize();hvMerkez.set(camera.position.x+hvYon.x*150,0,camera.position.z+hvYon.z*150);
 const yb=Math.max(0,Math.min(camera.position.y-YH*.6,300)),rz=(HV.ruz||8)/3.6,rx=Math.sin((HV.yon||200)*Math.PI/180)*rz,rzz=Math.cos((HV.yon||200)*Math.PI/180)*rz;
 const n=yag?Math.round(Math.min(YN,Math.max(YN*.35,YN*((HV.mm||1)/3)))):Math.round(YN*.8);
 const hiz=yag?(t=='firtina'?62:48):3.2,uzun=yag?4:0,sar=(v,a)=>((v+a)%(2*a)+2*a)%(2*a)-a;
 for(let i=0;i<n;i++){const by=ytaban[i*3+1]-hiz*hvZaman*(kar?(.7+(i%7)*.08):1);const y=((by%YH)+YH)%YH;
  const sal=kar?Math.sin(hvZaman*.9+i)*2.2:0,dx=(yag?rx*.6:rx*.35)*hvZaman,dz=(yag?rzz*.6:rzz*.35)*hvZaman;
  const x=hvMerkez.x+sar(ytaban[i*3]+dx+sal-hvMerkez.x,YR),z=hvMerkez.z+sar(ytaban[i*3+2]+dz-hvMerkez.z,YR);
  if(yag){const j=i*6;yp[j]=x;yp[j+1]=y+yb;yp[j+2]=z;yp[j+3]=x+rx*.05;yp[j+4]=y+yb+uzun;yp[j+5]=z+rzz*.05}else{const j=i*3;kp[j]=x;kp[j+1]=y+yb;kp[j+2]=z}}
 if(yag){yg.attributes.position.needsUpdate=true;yg.setDrawRange(0,n*2)}else{kg.attributes.position.needsUpdate=true;kg.setDrawRange(0,n)}
}
function havaUygula(){HV.tur=HV.manuel||HV.canli||'acik';setTime(+saat.value);HV.hemiBaz=hemi.intensity;
 const b=$('hv');if(b){const a=HV_AD[HV.tur];b.textContent=(HV.manuel?'Önizleme: ':'')+a[0]+(HV.manuel?' '+a[1]:(HV.sicak!=null?' '+HV.sicak+'°':''));b.title=HV.manuel?'Hava önizlemesi · canlıya dönmek için basmaya devam edin':'Şu anki hava: '+a[1]+(HV.sicak!=null?', '+HV.sicak+'°C':'')+' · önizleme için basın';b.classList.toggle('on',!!HV.manuel)}}
async function havaGetir(){try{const r=await fetch('https://api.open-meteo.com/v1/forecast?latitude=41.062&longitude=28.7037&timezone=Europe%2FIstanbul&current=weather_code,precipitation,wind_speed_10m,wind_direction_10m,cloud_cover,temperature_2m');
 const c=(await r.json()).current;if(!c)return;HV.kod=c.weather_code;HV.mm=c.precipitation||0;HV.ruz=c.wind_speed_10m||0;HV.yon=c.wind_direction_10m||0;HV.sicak=Math.round(c.temperature_2m);HV.canli=havaTur(c.weather_code,c.cloud_cover||0);havaUygula()}catch(e){console.warn('hava',e)}}
{const b=$('hv');if(b)b.onclick=()=>{const i=HV_SIRA.indexOf(HV.manuel);HV.manuel=HV_SIRA[(i+1)%HV_SIRA.length];havaUygula()}}
saat.addEventListener('input',()=>{HV.hemiBaz=hemi.intensity});
/* ---------- canlı katman: olay kamerası · taşınma kamyonları · yürüyen devriye görevlisi ----------
   Kontrol Merkezi M3h.olay / M3h.tasinma / M3h.devriye ile besler. Konumlar: blok adı, saha ya da 2D harita (x,y). */
const DK=document.createElement('div');DK.id='detk';document.body.append(DK);
const ETL=new Map();
/* 3D: binaların arkasında kalan etiketleri gizle (0,25 sn'de bir; yalnız kule yüksekliğinin altındaki etiketler) */
const ARKA={ray:new THREE.Raycaster(),son:0};
function arkaKontrol(){const n=performance.now();if(n-ARKA.son<250)return;ARKA.son=n;const me=KULE.map(k=>k.me),c=camera.position;
 const bak=e=>{if(!e.p||e.p.y>TH+2){e.arka=false;return}const d=e.p.clone().sub(c),L=d.length();ARKA.ray.set(c,d.normalize());ARKA.ray.far=L-3;e.arka=ARKA.ray.intersectObjects(me,false).length>0};
 for(const[,e]of ETL)bak(e);for(const k in IS)bak(IS[k])}
function etiket(k,html,p,cls){let e=ETL.get(k);if(!e){const d=document.createElement('div');d.className='et '+(cls||'');DK.append(d);e={d,html:''};ETL.set(k,e)}
 if(e.html!==html){e.d.innerHTML=html;e.html=html}e.p=p;e.canli=1;return e}
const etBasla=on=>{for(const[k,e]of ETL)if(k.startsWith(on))e.canli=0};
const etBitir=on=>{for(const[k,e]of ETL)if(k.startsWith(on)&&!e.canli){e.d.remove();ETL.delete(k)}};
const harita2=(x,y)=>px(x*2000/1063,y*2000/1063);
/* ışık sütunu */
const sutunDoku=(()=>{const c=document.createElement('canvas');c.width=4;c.height=256;const g=c.getContext('2d'),r=g.createLinearGradient(0,256,0,0);r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.3,'rgba(255,255,255,.6)');r.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=r;g.fillRect(0,0,4,256);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t})();
const OLAY_RENK={bad:'#ff4136',warn:'#ffb020',ok:'#3ddc84',info:'#4ea8ff'};
const SUTUN=[];
function isikSutunu(x,w,renk,omur=40){
 const g=new THREE.Group(),ek={transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,fog:false};
 const c=new THREE.Mesh(new THREE.CylinderGeometry(2.8,2.8,190,28,1,true).translate(0,95,0),new THREE.MeshBasicMaterial({color:renk,map:sutunDoku,...ek}));
 const ic=new THREE.Mesh(new THREE.CylinderGeometry(.9,.9,190,16,1,true).translate(0,95,0),new THREE.MeshBasicMaterial({color:'#ffffff',map:sutunDoku,...ek}));
 const h=new THREE.Mesh(new THREE.RingGeometry(3.5,5.5,48).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:renk,...ek}));h.position.y=.35;
 g.add(c,ic,h);g.position.set(x,0,-w);g.traverse(o=>o.renderOrder=8);scene.add(g);SUTUN.push({g,c,ic,h,t0:performance.now()/1000,omur})}
function sutunKare(){const n=performance.now()/1000;
 for(let i=SUTUN.length-1;i>=0;i--){const s=SUTUN[i],a=n-s.t0,f=a<.7?a/.7:a>s.omur-4?Math.max(0,(s.omur-a)/4):1,d=(a*.7)%1;
  s.c.material.opacity=f*(.5+.18*Math.sin(a*4));s.ic.material.opacity=f*.6;const k=1+d*5;s.h.scale.set(k,1,k);s.h.material.opacity=f*(1-d);
  if(a>s.omur){scene.remove(s.g);s.g.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose()});SUTUN.splice(i,1)}}}
/* olay kamerası: ekrana 45 sn dokunulmadıysa kamera olaya uçar, 9 sn bakar, eski yerine (ya da tura) döner */
let sonEl=Date.now(),sonUcus=0,OLAY_AKTIF=null;
['pointerdown','wheel','keydown'].forEach(ev=>addEventListener(ev,()=>{sonEl=Date.now();if(OLAY_AKTIF)OLAY_AKTIF.iptal=1},{capture:true,passive:true}));
const yazi=(()=>{const d=document.createElement('div');d.id='olay';d.innerHTML='<i></i><div><b></b><small></small></div>';document.body.append(d);return d})();
function olayYer(o){if(o.saha&&SAHA[o.saha])return[SAHA[o.saha].cx,SAHA[o.saha].cw];if(o.blok&&BLOK[o.blok]!=null){const a=ANK[BLOK[o.blok]];return[a.x,a.w]}if(o.x!=null)return harita2(o.x,o.y);return null}
const OTO={on:(()=>{try{return localStorage.getItem('bz1-3doto')==='1'}catch(e){return false}})()};
function otoAyarla(v){OTO.on=!!v;try{localStorage.setItem('bz1-3doto',v?'1':'0')}catch(e){}const b=$('oto');if(b){b.classList.toggle('on',OTO.on);b.setAttribute('aria-pressed',OTO.on?'true':'false');b.querySelector('span').textContent=OTO.on?'Otomatik takip: açık':'Otomatik takip: kapalı'}}
function olay(o){
 const y=olayYer(o),r=OLAY_RENK[o.renk]||OLAY_RENK.info;if(y)isikSutunu(y[0],y[1],r);
 yazi.querySelector('i').style.background=r;yazi.querySelector('b').textContent=o.baslik||'';yazi.querySelector('small').textContent=o.alt||'';
 yazi.classList.add('ac');clearTimeout(yazi.zam);yazi.zam=setTimeout(()=>yazi.classList.remove('ac'),10000);
 const gizli=window.frameElement&&frameElement.offsetParent===null;
 if(!y||!OTO.on||gizli||OLAY_AKTIF||RG.g||mode==='yuru'||fotoMode||Date.now()-sonEl<45000||Date.now()-sonUcus<60000)return;
 sonUcus=Date.now();const kayit={mode,p:camera.position.clone(),t:controls.target.clone()};OLAY_AKTIF=kayit;
 if(mode==='tur')setMode('orbit');
 const T=V(y[0],14,y[1]),yon=new THREE.Vector3(camera.position.x-T.x,0,camera.position.z-T.z);if(yon.lengthSq()<1)yon.set(1,0,1);yon.normalize();
 anim={t:0,sure:2.6,p0:camera.position.clone(),t0:controls.target.clone(),p1:T.clone().add(yon.multiplyScalar(140)).setY(110),t1:T};
 setTimeout(()=>{if(OLAY_AKTIF!==kayit)return;if(kayit.iptal){OLAY_AKTIF=null;return}
  anim={t:0,sure:2.6,p0:camera.position.clone(),t0:controls.target.clone(),p1:kayit.p,t1:kayit.t,son:()=>{if(kayit.mode==='tur'){setMode('tur');controls.target.copy(V(-85,10,285));tourA=Math.atan2(camera.position.z+285,camera.position.x+85)}OLAY_AKTIF=null}}},11000)}
/* panelden tıklanınca: her zaman uç, olay yazısını göster, geri dönme */
function odakGit(o){const y=olayYer(o),r=OLAY_RENK[o.renk]||OLAY_RENK.info;if(!y)return;isikSutunu(y[0],y[1],r);
 yazi.querySelector('i').style.background=r;yazi.querySelector('b').textContent=o.baslik||'';yazi.querySelector('small').textContent=o.alt||'';
 yazi.classList.add('ac');clearTimeout(yazi.zam);yazi.zam=setTimeout(()=>yazi.classList.remove('ac'),10000);
 if(OLAY_AKTIF)OLAY_AKTIF.iptal=1;OLAY_AKTIF=null;if(fotoMode)leaveFoto();if(mode!=='orbit')setMode('orbit');sonUcus=Date.now();
 const T=V(y[0],14,y[1]),yon=new THREE.Vector3(camera.position.x-T.x,0,camera.position.z-T.z);if(yon.lengthSq()<1)yon.set(1,0,1);yon.normalize();
 anim={t:0,sure:2.2,p0:camera.position.clone(),t0:controls.target.clone(),p1:T.clone().add(yon.multiplyScalar(120)).setY(95),t1:T}}
/* taşınma kamyonları */
const KM={kabin:M('#1d4ed8',{roughness:.5}),serit:M('#f59e0b',{roughness:.6}),kasa:M('#f4f4f2',{roughness:.6})};
function kamyon(){const g=new THREE.Group(),b=(mat,x,y,z,sx,sy,sz)=>{const me=new THREE.Mesh(cube,mat);me.scale.set(sx,sy,sz);me.position.set(x,y,z);me.castShadow=true;g.add(me)};
 b(KM.kasa,0,2.05,-.7,2.5,3.1,6.4);b(KM.serit,0,1.3,-.7,2.56,.4,6.45);b(KM.kabin,0,1.45,3.35,2.4,2.2,1.9);b(m.cglass,0,2.05,4.32,2.2,.85,.1);
 for(const z of[-2.9,-1.6,3.3])for(const x of[-1.12,1.12])b(m.tyre,x,.45,z,.36,.9,.9);g.scale.setScalar(1.25);return g}
let TASL=[];const KAMY=new Map();
const saatYaz=ts=>{const d=new Date(ts);return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
function tasinmaKare(){
 const now=Date.now(),say={};etBasla('t_');const var_=new Set();
 for(const k of TASL){if(k.iptal||k.bitti||k.tur==='tadilat'||now<k.bas-30*6e4||now>k.bit||BLOK[k.blok]==null)continue;
  const a=ANK[BLOK[k.blok]],K=KULE[a.ki],i=say[k.blok]=(say[k.blok]||0)+1;let dx=-85-K.x,dw=285-K.w;const l=Math.hypot(dx,dw)||1;dx/=l;dw/=l;
  const off=Math.max(K.W,K.D)/2+9,x=K.x+dx*off+dw*(i-1)*4,w=K.w+dw*off-dx*(i-1)*4;
  let g=KAMY.get(k.id);if(!g){g=kamyon();scene.add(g);KAMY.set(k.id,g);renderer.shadowMap.needsUpdate=true}
  g.position.set(x,0,-w);g.rotation.y=Math.atan2(dw,dx);var_.add(k.id);
  etiket('t_'+k.id,`<b>🚚 Taşınma · ${k.blok}${k.daire?'/'+k.daire:''} · ${saatYaz(k.bas)}–${saatYaz(k.bit)}</b>`,V(x,9,w),'tasi')}
 for(const[id,g]of KAMY)if(!var_.has(id)){scene.remove(g);KAMY.delete(id);renderer.shadowMap.needsUpdate=true}
 etBitir('t_')}
setInterval(tasinmaKare,5000);
/* yürüyen devriye görevlisi + o turun izi */
const kisiMat=M('#22c55e',{emissive:'#22c55e',emissiveIntensity:.9,roughness:.5}),tenMat=M('#f1d3b3');
const izMat=new THREE.MeshBasicMaterial({color:'#3ddc84',transparent:true,opacity:.8,blending:THREE.AdditiveBlending,depthWrite:false,fog:false});
function figur(){const g=new THREE.Group(),govde=new THREE.Mesh(new THREE.CylinderGeometry(.5,.6,1.6,14),kisiMat);govde.position.y=1.15;
 const bas=new THREE.Mesh(new THREE.SphereGeometry(.42,16,12),tenMat);bas.position.y=2.35;
 const hl=new THREE.Mesh(new THREE.RingGeometry(1.6,3.6,40).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:'#3ddc84',transparent:true,opacity:.7,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));hl.position.y=.12;
 const isr=new THREE.Mesh(new THREE.CylinderGeometry(.25,.6,22,16,1,true).translate(0,14,0),new THREE.MeshBasicMaterial({color:'#3ddc84',transparent:true,opacity:.6,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,fog:false}));
 const top=new THREE.Mesh(new THREE.SphereGeometry(1.1,16,12),new THREE.MeshBasicMaterial({color:'#7dffb0',fog:false}));top.position.y=25.5;
 g.add(govde,bas,hl,isr,top);g.traverse(o=>o.renderOrder=7);g.scale.setScalar(2.8);g.userData.hl=hl;g.userData.top=top;scene.add(g);return g}
const DV={kisi:new Map(),iz:null,izJ:''};
function devriye(v){
 etBasla('d_');
 if(!v){for(const[,o]of DV.kisi)scene.remove(o.g);DV.kisi.clear();if(DV.iz){scene.remove(DV.iz);DV.iz.geometry.dispose();DV.iz=null;DV.izJ=''}etBitir('d_');return}
 const var_=new Set();
 for(const k of v.kisiler||[]){const[x,w]=harita2(k.x,k.y);let o=DV.kisi.get(k.ad);if(!o){o={g:figur(),x,w,lp:new THREE.Vector3()};o.g.position.set(x,0,-w);o.lp.set(x,7,-w);DV.kisi.set(k.ad,o)}o.x=x;o.w=w;var_.add(k.ad);
}   // ad etiketi Kontrol Merkezi'nin kendi görevli etiketinden geliyor (çift olmasın)
 for(const[ad,o]of DV.kisi)if(!var_.has(ad)){scene.remove(o.g);DV.kisi.delete(ad)}
 etBitir('d_');
 const j=JSON.stringify(v.iz||[]);if(j!==DV.izJ){DV.izJ=j;if(DV.iz){scene.remove(DV.iz);DV.iz.geometry.dispose();DV.iz=null}
  const P=(v.iz||[]).map(([x,y])=>{const[a,b]=harita2(x,y);return new THREE.Vector3(a,.9,-b)});
  if(P.length>1){DV.iz=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(P,false,'centripetal'),Math.min(600,P.length*24),.9,8,false),izMat);DV.iz.renderOrder=6;scene.add(DV.iz)}}}
function devriyeKare(dt){const n=performance.now()/1000;
 for(const[,o]of DV.kisi){const g=o.g,dx=o.x-g.position.x,dz=-o.w-g.position.z,d=Math.hypot(dx,dz);
  if(d>.05){const s=Math.min(d,dt*Math.max(3,d*.6));g.position.x+=dx/d*s;g.position.z+=dz/d*s;g.rotation.y=Math.atan2(dx,dz);g.position.y=Math.abs(Math.sin(n*9))*.35}else g.position.y=0;
  o.lp.set(g.position.x,7.5,g.position.z);const p=(n*.8)%1;g.userData.hl.scale.set(1+p*1.2,1,1+p*1.2);g.userData.hl.material.opacity=.85*(1-p);g.userData.top.position.y=25.5+Math.sin(n*3)*.5}
 izMat.opacity=.55+.25*Math.sin(n*2.5)}


/* ⚡ Elektrikli araç şarj istasyonu · C3–C4 önü · 4 normal + 1 hızlı (veri gelirse şarj animasyonu) */
const EV={X:-115,W:[202.6,206.6,210.6,214.6,218.6],HIZLI:4,yer:[],L:null,son:0};
const evDoku=(renk,hizli)=>{const c=document.createElement('canvas');c.width=176;c.height=144;const g=c.getContext('2d');
 g.strokeStyle=renk;g.lineWidth=7;g.strokeRect(8,8,160,128);g.fillStyle=renk;g.globalAlpha=.16;g.fillRect(8,8,160,128);g.globalAlpha=1;
 g.beginPath();g.moveTo(96,22);g.lineTo(62,78);g.lineTo(88,78);g.lineTo(78,122);g.lineTo(116,62);g.lineTo(90,62);g.closePath();g.fill();
 if(hizli){g.font='800 22px system-ui';g.textAlign='center';g.fillText('HIZLI',134,124)}
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return t};
const evAkis=(()=>{const c=document.createElement('canvas');c.width=64;c.height=4;const g=c.getContext('2d');const r=g.createLinearGradient(0,0,64,0);
 r.addColorStop(0,'rgba(255,255,255,0)');r.addColorStop(.5,'rgba(255,255,255,1)');r.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle='#333';g.fillRect(0,0,64,4);g.fillStyle=r;g.fillRect(16,0,32,4);
 const t=new THREE.CanvasTexture(c);t.wrapS=THREE.RepeatWrapping;t.repeat.set(5,1);return t})();
const evGovde=M('#eef3f8',{roughness:.35}),evKoyu=M('#1f2937',{roughness:.6});
{const k=new THREE.Mesh(cube,m.curb);k.scale.set(.9,.16,20.5);k.position.set(EV.X-3.4,.08,-210.6);k.receiveShadow=true;scene.add(k)}
EV.W.forEach((w,i)=>{const hz=i===EV.HIZLI,renk=hz?'#38bdf8':'#3ddc84';
 const zemin=new THREE.Mesh(new THREE.PlaneGeometry(4.6,3.5),new THREE.MeshBasicMaterial({map:evDoku(renk,hz),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
 zemin.rotation.x=-Math.PI/2;zemin.position.set(EV.X,.07,-w);scene.add(zemin);
 const dolgu=new THREE.Mesh(new THREE.PlaneGeometry(4.3,3.2),new THREE.MeshBasicMaterial({color:hz?'#0284c7':'#16a34a',transparent:true,opacity:.6,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
 dolgu.rotation.x=-Math.PI/2;dolgu.position.set(EV.X,.065,-w);scene.add(dolgu);
 const g=new THREE.Group();g.position.set(EV.X-3.4,.16,-w);scene.add(g);
 const sx=hz?1.0:.55,sy=hz?2.2:1.5,sz=hz?.75:.42;
 const gv=new THREE.Mesh(cube,evGovde);gv.scale.set(sz,sy,sx);gv.position.y=sy/2;gv.castShadow=true;g.add(gv);
 const isr=M(renk,{emissive:renk,emissiveIntensity:1.2});const ser=new THREE.Mesh(cube,isr);ser.scale.set(sz+.04,.16,sx+.04);ser.position.y=sy-.12;g.add(ser);
 const ekr=new THREE.Mesh(cube,M('#0b1220',{emissive:renk,emissiveIntensity:.35}));ekr.scale.set(.06,sy*.28,sx*.7);ekr.position.set(sz/2+.02,sy*.62,0);g.add(ekr);
 const hav=new THREE.Mesh(new THREE.PlaneGeometry(9,9),new THREE.MeshBasicMaterial({map:isikDoku,color:renk,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));
 hav.rotation.x=-Math.PI/2;hav.position.set(EV.X-1.5,.09,-w);scene.add(hav);
 EV.yer.push({w,hz,renk,zemin,dolgu,isr,ekr,hav,araba:null,kablo:null,pil:null,durum:'bos',yuzde:0,kw:0})});
{const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');g.fillStyle='#0369a1';g.fillRect(0,0,128,128);g.strokeStyle='#fff';g.lineWidth=8;g.strokeRect(6,6,116,116);g.fillStyle='#fff';
 g.beginPath();g.moveTo(72,16);g.lineTo(38,70);g.lineTo(62,70);g.lineTo(52,112);g.lineTo(90,54);g.lineTo(66,54);g.closePath();g.fill();const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;
 const T=new THREE.Group();const dir=new THREE.Mesh(new THREE.CylinderGeometry(.07,.07,3.6,8),M('#9ca3af',{metalness:.6,roughness:.4}));dir.position.y=1.8;T.add(dir);
 const lv=new THREE.Mesh(new THREE.BoxGeometry(.08,1.5,1.5),[M('#0369a1'),M('#0369a1'),M('#0369a1'),M('#0369a1'),M('#fff',{map:t}),M('#fff',{map:t})]);lv.rotation.y=Math.PI/2;lv.position.y=3.4;T.add(lv);
 const lv2=lv.clone();lv2.rotation.y=0;T.add(lv2);T.children.forEach(o=>o.castShadow=true);T.position.set(EV.X-3.4,0,-199.6);scene.add(T);EV.tabela=T}
function evUc(){if(fotoMode)leaveFoto();if(mode!=='orbit')setMode('orbit');
 anim={t:0,sure:1.8,p0:camera.position.clone(),t0:controls.target.clone(),p1:new THREE.Vector3(EV.X+10,21,-(210.6-30)),t1:new THREE.Vector3(EV.X,0,-210.6)}}
const evCc=['#f8fafc','#2563eb','#d1d5db','#b91c1c','#e5e7eb'];
function evAraba(renk){const g=new THREE.Group(),b=(mat,x,y,z,sx,sy,sz)=>{const me=new THREE.Mesh(cube,mat);me.scale.set(sx,sy,sz);me.position.set(x,y,z);me.castShadow=true;g.add(me)};
 const c=M(renk,{roughness:.35,metalness:.3});b(c,0,.68,0,4.3,.66,1.82);b(m.cglass,.2,1.25,0,2.3,.5,1.6);b(c,.2,1.55,0,1.9,.1,1.5);for(const x of[-1.35,1.35])b(m.tyre,x,.33,0,.66,.66,1.86);return g}
function evKablo(y,renk){const w=y.w,p=[V(EV.X-3.15,1.05,w),V(EV.X-2.9,.35,w+.2),V(EV.X-2.4,.3,w+.35),V(EV.X-2.05,.75,w+.5)];
 const mat=new THREE.MeshBasicMaterial({color:renk,map:evAkis,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,fog:false});
 const t=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p),24,.09,6),mat);scene.add(t);return t}
function evPil(y){const g=new THREE.Group();const cer=new THREE.Mesh(cube,new THREE.MeshBasicMaterial({color:'#0b1220',transparent:true,opacity:.7,fog:false}));cer.scale.set(2.6,.5,.12);g.add(cer);
 const dol=new THREE.Mesh(cube,new THREE.MeshBasicMaterial({color:'#3ddc84',fog:false}));dol.scale.set(2.4,.34,.14);g.add(dol);g.userData.dol=dol;g.position.set(EV.X,2.9,-y.w);scene.add(g);return g}
function evUygula(){const L=EV.L;let sarj=0,kw=0;
 EV.yer.forEach((y,i)=>{const d=L&&L[i]||{durum:'bos'};y.durum=d.durum||'bos';y.kw=+d.kw||0;y.hedef=Math.max(0,Math.min(100,+d.yuzde||0));
  const dolu=y.durum!=='bos';
  if(dolu&&!y.araba){y.araba=evAraba(evCc[i%evCc.length]);y.araba.position.set(EV.X,0,-y.w);scene.add(y.araba);renderer.shadowMap.needsUpdate=true}
  if(!dolu&&y.araba){scene.remove(y.araba);y.araba=null;renderer.shadowMap.needsUpdate=true}
  const sj=y.durum==='sarj';
  if(sj&&!y.kablo){y.kablo=evKablo(y,y.renk);y.pil=evPil(y);y.yuzde=y.hedef}
  if(!sj&&y.kablo){scene.remove(y.kablo);scene.remove(y.pil);y.kablo=y.pil=null}
  if(sj){sarj++;kw+=y.kw}});
 const n=EV.yer.filter(y=>y.durum!=='bos').length;
 etiket('ev_','<b>⚡ EV Şarj</b>',V(EV.X-2,4.5,210.6),'ev');
 const e=ETL.get('ev_');if(e&&!e.d.dataset.tik){e.d.dataset.tik=1;e.d.style.pointerEvents='auto';e.d.style.cursor='pointer';e.d.title='Şarj istasyonuna git';e.d.addEventListener('click',ev=>{ev.stopPropagation();evUc()})}}
function evKare(dt){const n=performance.now()/1000;evAkis.offset.x-=dt*1.6;EV.tabela.visible=NIGHT<.5;
 for(const y of EV.yer){const sj=y.durum==='sarj',bos=y.durum==='bos';
  const p=bos?.55+.45*Math.sin(n*2+y.w):sj?1:.35;y.zemin.material.opacity=NIGHT>.5?p:Math.max(p,.85);y.dolgu.material.opacity=(1-NIGHT)*(bos?.45+.2*Math.sin(n*2+y.w):.6);y.dolgu.visible=NIGHT<.97;
  y.isr.emissiveIntensity=(sj?1.4+Math.sin(n*5)*.8:1)*(1+NIGHT*1.5);y.ekr.material.emissiveIntensity=sj?.9+NIGHT:.3+NIGHT*.5;
  y.hav.material.opacity=NIGHT*(sj?.55:.3);y.hav.visible=NIGHT>.03;
  if(y.pil){y.yuzde+=(y.hedef-y.yuzde)*Math.min(1,dt*.8);const f=Math.max(.04,y.yuzde/100),d=y.pil.userData.dol;d.scale.x=2.4*f;d.position.x=-1.2+1.2*f;
   d.material.color.set(y.yuzde<30?'#f59e0b':y.hz?'#38bdf8':'#3ddc84');y.pil.quaternion.copy(camera.quaternion);y.pil.position.y=2.9+Math.sin(n*2+y.w)*.08}}}
evUygula();

/* 🩻 Bina röntgeni: bloğa dokununca bina şeffaflaşır, katlar görünür, arızalı kat yanar */
const RG={id:null,k:null,g:null,tara:null,kat:[],t:0};
const RG_RENK={yeni:'#ef4444',isleniyor:'#f59e0b',bitti:'#22c55e'};
function katNo(s){s=String(s||'').toLocaleLowerCase('tr');if(!s)return null;if(s.includes('çatı'))return FL-1;if(s.includes('zemin'))return 0;if(s.includes('bodrum'))return -1;const n=parseInt(s);return isNaN(n)?null:Math.min(FL-1,n)}
function rontgenKapat(){if(!RG.k)return;const mt=RG.k.me.material;mt.transparent=false;mt.opacity=1;mt.depthWrite=true;RG.k.me.castShadow=true;
 scene.remove(RG.g);RG.g.traverse(o=>{if(o.geometry&&o.geometry!==RG.geo&&o.geometry!==RG.kenar)o.geometry.dispose()});RG.geo.dispose();RG.kenar.dispose();
 RG.k=RG.g=RG.id=null;RG.kat=[];etBasla('rg_');etBitir('rg_');renderer.shadowMap.needsUpdate=true}
function rontgen(id,L,yenile){
 if(!id){rontgenKapat();return}
 const ai=BLOK[id];if(ai==null)return;const a=ANK[ai],k=KULE[a.ki];
 if(!(yenile&&RG.id===id)){rontgenKapat();
  RG.id=id;RG.k=k;RG.t=0;const mt=k.me.material;mt.transparent=true;mt.opacity=.16;mt.depthWrite=false;k.me.castShadow=false;renderer.shadowMap.needsUpdate=true;
  const sh=new THREE.Shape(k.pts.map(p=>new THREE.Vector2(p[0]-k.x,p[1]-k.w)));
  RG.geo=new THREE.ExtrudeGeometry(sh,{depth:.22,bevelEnabled:false}).rotateX(-Math.PI/2);RG.kenar=new THREE.EdgesGeometry(RG.geo);
  const g=new THREE.Group();g.position.set(k.x,0,-k.w);RG.g=g;scene.add(g);
  const tm=new THREE.MeshBasicMaterial({color:'#7dd3fc',transparent:true,opacity:.13,depthWrite:false,fog:false}),km=new THREE.LineBasicMaterial({color:'#7dd3fc',transparent:true,opacity:.55,fog:false});
  for(let f=0;f<FL;f++){const y=f*FH+.05,me=new THREE.Mesh(RG.geo,tm);me.position.y=y;me.renderOrder=5;g.add(me);const ln=new THREE.LineSegments(RG.kenar,km);ln.position.y=y;g.add(ln)}
  const dik=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.ExtrudeGeometry(sh,{depth:TH,bevelEnabled:false}).rotateX(-Math.PI/2)),new THREE.LineBasicMaterial({color:'#bae6fd',transparent:true,opacity:.8,fog:false}));g.add(dik);
  RG.tara=new THREE.Mesh(RG.geo,new THREE.MeshBasicMaterial({color:'#e0f2fe',transparent:true,opacity:.5,blending:THREE.AdditiveBlending,depthWrite:false,fog:false}));RG.tara.scale.set(1.08,1,1.08);g.add(RG.tara);
  const T=V(k.x,22,k.w),yon=camera.position.clone().sub(T).setY(0);if(yon.lengthSq()<1)yon.set(1,0,1);yon.normalize();
  if(fotoMode)leaveFoto();if(mode!=='orbit')setMode('orbit');
  const uz=Math.max(k.W,k.D)*3+95,ray=new THREE.Raycaster(),digr=KULE.filter(x=>x!==k).map(x=>x.me);let p1=null,enAz=1e9,enP=null;
  for(const da of [0,.5,-.5,1,-1,1.6,-1.6,2.3,-2.3,Math.PI]){const d=yon.clone().applyAxisAngle(new THREE.Vector3(0,1,0),da),P=T.clone().add(d.multiplyScalar(uz)).setY(78);let kapan=0;
   for(const hy of [8,22,36]){const H=V(k.x,hy,k.w),dir=H.clone().sub(P),L=dir.length();ray.set(P,dir.normalize());ray.far=L-Math.max(k.W,k.D)*.6;if(ray.intersectObjects(digr,false).length)kapan++}
   if(!kapan){p1=P;break}if(kapan<enAz){enAz=kapan;enP=P}}
  anim={t:0,sure:1.6,p0:camera.position.clone(),t0:controls.target.clone(),p1:p1||enP,t1:T}}
 for(const o of RG.kat)RG.g.remove(o.me);RG.kat=[];etBasla('rg_');
 const acik=(L||[]).filter(x=>x.s!=='bitti'),goster=acik.length?acik:(L||[]).slice(0,3),bel=[];const kat={};
 for(const x of goster){const f=katNo(x.kat);if(f==null){bel.push(x);continue}(kat[f]=kat[f]||[]).push(x)}
 for(const f in kat){const X=kat[f],s=X.some(x=>x.s==='yeni')?'yeni':X.some(x=>x.s==='isleniyor')?'isleniyor':'bitti',y=Math.max(0,+f)*FH+.05;
  const me=new THREE.Mesh(RG.geo,new THREE.MeshBasicMaterial({color:RG_RENK[s],transparent:true,opacity:.6,depthWrite:false,fog:false}));me.scale.set(1.1,2.2,1.1);me.position.y=y;me.renderOrder=6;RG.g.add(me);RG.kat.push({me,s});
  const ad=+f<0?'Bodrum':+f===0?'Zemin kat':(+f)+'. kat',ilk=String(X[0].k||'').replace(/^🧰 İş · /,'');
  etiket('rg_'+f,`<b><s style="background:${RG_RENK[s]}"></s>${ad} · ${ilk.length>34?ilk.slice(0,33)+'…':ilk}${X.length>1?` <u>+${X.length-1}</u>`:''}</b>`,V(RG.k.x,y+1.6,RG.k.w),'rg')}
 etiket('rg_ust',`<b>🩻 ${id} Blok · ${FL} kat · ${acik.length?`<span>${acik.length} açık arıza</span>`:'açık arıza yok'}${bel.length?` · ${bel.length} katı belirtilmemiş`:''}</b>`,V(RG.k.x,TH+9,RG.k.w),'rg ust');
 etBitir('rg_')}
function rgKare(dt){if(!RG.g)return;RG.t+=dt;const n=performance.now()/1000;
 const c=(RG.t<1.6?RG.t/1.6:((RG.t-1.6)%4.5)/4.5);RG.tara.position.y=c*TH;RG.tara.material.opacity=.55*Math.sin(Math.PI*Math.min(1,c*1.02));
 for(const o of RG.kat)o.me.material.opacity=o.s==='bitti'?.45:.45+.35*Math.sin(n*5)}

/* 📹 Kameralar: direk + kamera + görüş konisi (Kontrol Merkezi'nden gelir; yalnız devriye modunda) */
const KMR={g:new THREE.Group(),L:[],k:''};scene.add(KMR.g);
const KMR_R={aktif:'#38bdf8',yok:'#ef4444',alarm:'#ef4444',bilinmiyor:'#94a3b8'};
const kmrDirek=new THREE.CylinderGeometry(.12,.15,5,8),kmrGovde=new THREE.BoxGeometry(1.2,.55,.55),kmrLens=new THREE.CylinderGeometry(.2,.2,.2,12).rotateZ(Math.PI/2),kmrLed=new THREE.SphereGeometry(.14,8,8);
const kmrKoni=new THREE.ConeGeometry(6,30,28,1,true).translate(0,-15,0).rotateZ(Math.PI/2);
const kmrMat={direk:M('#9ca3af',{metalness:.5,roughness:.4}),govde:M('#f1f5f9'),lens:new THREE.MeshBasicMaterial({color:'#0f172a'})};
function kameralar(L){const k=JSON.stringify(L||[]);if(k===KMR.k)return;KMR.k=k;
 for(const o of KMR.L){KMR.g.remove(o.g);o.kon&&o.kon.material.dispose();o.led.material.dispose()}KMR.L=[];etBasla('km_');
 for(const c of (L||[])){const [x,w]=harita2(c.x,c.y),a=(c.yon||0)*RD,[x2,w2]=harita2(c.x+Math.cos(a)*10,c.y+Math.sin(a)*10);
  const g=new THREE.Group();g.position.set(x,0,-w);KMR.g.add(g);
  const d=new THREE.Mesh(kmrDirek,kmrMat.direk);d.position.y=2.5;g.add(d);
  const kg=new THREE.Group();kg.position.y=5.1;kg.rotation.y=Math.atan2(w2-w,x2-x);g.add(kg);
  const gv=new THREE.Mesh(kmrGovde,kmrMat.govde);kg.add(gv);const ln=new THREE.Mesh(kmrLens,kmrMat.lens);ln.position.x=.65;kg.add(ln);
  const renk=KMR_R[c.d]||KMR_R.bilinmiyor;const led=new THREE.Mesh(kmrLed,new THREE.MeshBasicMaterial({color:renk,fog:false}));led.position.set(.55,.33,0);kg.add(led);
  let kon=null;if(c.tip!=='park'&&c.d!=='yok'){kon=new THREE.Mesh(kmrKoni,new THREE.MeshBasicMaterial({color:renk,transparent:true,opacity:.12,side:THREE.DoubleSide,depthWrite:false,blending:THREE.AdditiveBlending,fog:false}));kon.rotation.z=-.1;kg.add(kon)}
  KMR.L.push({g,led,kon,d:c.d||'bilinmiyor',f:Math.random()*6});
  if(c.d==='yok'||c.d==='alarm')etiket('km_'+c.no,`<b>📹 ${c.no} · ${c.d==='yok'?'çalışmıyor':'alarm'}</b>`,V(x,8,w),'kam yok')}
 etBitir('km_')}
function kmrKare(){if(!KMR.L.length)return;const n=performance.now()/1000;
 for(const o of KMR.L){const yan=o.d==='yok'||o.d==='alarm';o.led.visible=!yan||Math.sin(n*6+o.f)>-.2;
  if(o.kon)o.kon.material.opacity=(o.d==='alarm'?.25+.12*Math.sin(n*6):o.d==='aktif'?.14:.07)*(.55+.45*NIGHT)}}

/* 🚌 Otobüs kapıda: Giriş 1'in dışındaki durak, yaklaşan otobüs (İETT canlı, Kontrol Merkezi'nden) */
const OTB_ACIK=false; // 🚌 otobüs durağı şimdilik kapalı (İETT servisi hazır olunca true)
const OTB={g:null,otb:null,t:0,gel:false,k:''};
{const K=KAPILAR[0],ox=-K.nx,ow=-K.nw,dur=[K.gx+ox*13+K.tx*22,K.gw+ow*13+K.tw*22],g=new THREE.Group();g.position.set(dur[0],0,-dur[1]);g.rotation.y=Math.atan2(K.tw,K.tx);scene.add(g);
 const cam=new THREE.MeshStandardMaterial({color:'#bfe3ff',transparent:true,opacity:.35,roughness:.1,metalness:.1}),cer=M('#334155',{metalness:.6,roughness:.4});
 const b=(m,x,y,z,sx,sy,sz)=>{const o=new THREE.Mesh(cube,m);o.scale.set(sx,sy,sz);o.position.set(x,y,z);o.castShadow=true;g.add(o);return o};
 b(cer,0,2.6,0,4.2,.12,1.6);b(cam,0,1.35,-.75,4,2.4,.06);b(cer,-2,1.3,-.6,.1,2.6,.1);b(cer,2,1.3,-.6,.1,2.6,.1);b(M('#64748b'),0,.45,-.35,3,.1,.5);
 const lev=b(new THREE.MeshBasicMaterial({color:'#e11d48'}),2.6,2.2,.2,.1,.9,.9);lev.material.color.set('#d97706');
 OTB.g=g;OTB.dur=dur;OTB.K=K;g.visible=OTB_ACIK;
 const ob=new THREE.Group();const ana=M('#e5262b',{roughness:.5}),cm=M('#1e293b',{roughness:.2,metalness:.3});
 const bb=(m,x,y,z,sx,sy,sz)=>{const o=new THREE.Mesh(cube,m);o.scale.set(sx,sy,sz);o.position.set(x,y,z);o.castShadow=true;ob.add(o)};
 bb(ana,0,1.75,0,11.5,2.7,2.5);bb(cm,.4,2.25,0,10.6,.9,2.56);bb(M('#f1f5f9'),0,3.15,0,11.3,.12,2.4);for(const x of[-3.8,3.6])bb(m.tyre,x,.45,0,1,.9,2.6);
 const on=new THREE.Mesh(cube,new THREE.MeshBasicMaterial({color:'#fde68a'}));on.scale.set(.1,.3,2);on.position.set(5.8,1.1,0);ob.add(on);
 ob.visible=false;scene.add(ob);OTB.otb=ob;OTB.yol=[K.gx+ox*18.5,K.gw+ow*18.5];}
function otobus(L){if(!OTB_ACIK)return;const k=JSON.stringify((L||[]).map(h=>[h.hat,(h.otobusler||[]).slice(0,1).map(o=>[o.kalanDurak,o.dk])]));if(k===OTB.k)return;OTB.k=k;
 const parca=(L||[]).map(h=>{const o=(h.otobusler||[])[0];return `${h.hat} <i>${o?(o.dk<=0?'durakta':o.dk+' dk'):'—'}</i>`});
 const yakin=(L||[]).some(h=>(h.otobusler||[]).some(o=>o.kalanDurak<=1));
 if(parca.length)etiket('otb_',`<b>🚌 ${parca.join(' · ')}</b>`,V(OTB.dur[0],6,OTB.dur[1]),'otb');else{etBasla('otb_');etBitir('otb_')}
 if(yakin&&!OTB.gel){OTB.gel=true;OTB.t=0;OTB.otb.visible=true}else if(!yakin&&OTB.gel){OTB.gel=false}}
function otbKare(dt){if(!OTB.otb)return;const K=OTB.K;
 if(OTB.gel)OTB.t=Math.min(1,OTB.t+dt/9);else if(OTB.otb.visible){OTB.t+=dt/9;if(OTB.t>2){OTB.otb.visible=false;OTB.t=0}}
 if(!OTB.otb.visible)return;const e=OTB.t<=1?1-Math.pow(1-OTB.t,3):1+(OTB.t-1)*(OTB.t-1)*1.5,d=-90+e*112;
 OTB.otb.position.set(OTB.yol[0]+K.tx*d,0,-(OTB.yol[1]+K.tw*d));OTB.otb.rotation.y=Math.atan2(K.tw,K.tx)}

/* ❄️ Buzlanma: yollar buz mavisine döner (tuzlandıkça normale), kapılarda ve sitenin ortasında durum etiketi */
const BUZ={k:'',a:0,hedef:0,orj:null,renk:new THREE.Color('#9fd4ff')};
function buzlanma(o){const k=JSON.stringify(o||null);if(k===BUZ.k)return;BUZ.k=k;
 const L=(o&&o.aktif&&Array.isArray(o.noktalar))?o.noktalar:[],tam=L.filter(n=>n.tamam).length;
 BUZ.hedef=o&&o.aktif?.8*(L.length?1-tam/L.length:1):0;
 etBasla('buz_');
 if(o&&o.aktif){
  L.forEach((n,i)=>{if(n.kapi==null||!KAPILAR[n.kapi])return;const K=KAPILAR[n.kapi];
   etiket('buz_'+i,`<b>${n.tamam?'✅':'❄️'} ${n.ad}</b>`,V(K.gx+K.nx*10,4,K.gw+K.nw*10),'buz'+(n.tamam?' ok':''))});
  etiket('buz_s',`<b>❄️ Buzlanma riski · ${tam}/${L.length} tuzlandı</b>`,V(-85,34,285),'buz ust'+(L.length&&tam===L.length?' ok':''))}
 etBitir('buz_')}
function buzKare(dt){if(!BUZ.orj)BUZ.orj=[m.road,m.path,m.asph].map(x=>x.color.clone());
 const y=BUZ.a+(BUZ.hedef-BUZ.a)*Math.min(1,dt*1.5);if(Math.abs(y-BUZ.a)<.0005&&BUZ.a===BUZ.hedef)return;BUZ.a=Math.abs(y-BUZ.hedef)<.001?BUZ.hedef:y;
 [m.road,m.path,m.asph].forEach((x,i)=>x.color.copy(BUZ.orj[i]).lerp(BUZ.renk,BUZ.a))}
window.M3h={buzlanma,ayarla:t=>{HV.manuel=t||null;havaUygula()},
 olay,git:o=>odakGit(o),tasinma:L=>{TASL=Array.isArray(L)?L:[];tasinmaKare()},devriye,
 sarj:L=>{const k=JSON.stringify(L||null);if(k===EV.k)return;EV.k=k;EV.L=Array.isArray(L)?L:null;evUygula()},
 sarjBak:()=>evUc(),
 rontgen:(id,L,yenile)=>rontgen(id,L,yenile),
 kameralar:L=>kameralar(L),
 otobus:L=>otobus(L),
 saha:(id,acik)=>{const S=SAHA[id];if(S&&S.on!==!!acik){S.on=!!acik;S.kirp=1}},
 sahaBak:(id,dx=-38,yuk=62,dw=-52)=>{const S=SAHA[id];if(!S)return;anim=null;if(fotoMode)leaveFoto();setMode('orbit');controls.target.set(S.cx,0,-S.cw);camera.position.set(S.cx+dx,yuk,-(S.cw+dw));controls.update()},
 kapi:(i=0,uz=38,yuk=16,yan=-14)=>{const K=KAPILAR[i];if(!K)return;anim=null;if(fotoMode)leaveFoto();setMode('orbit');controls.target.set(K.gx,3,-K.gw);camera.position.set(K.gx-K.nx*uz+K.tx*yan,yuk,-(K.gw-K.nw*uz+K.tw*yan));controls.update()}};
renderer.setAnimationLoop(()=>{
 if(window.frameElement&&frameElement.offsetParent===null){clock.getDelta();return}
 const dt=Math.min(.25,clock.getDelta());
 havaKare(dt);sahaKare(dt);sutunKare();devriyeKare(dt);evKare(dt);rgKare(dt);kmrKare();otbKare(dt);buzKare(dt);for(const id in SAHA)SAHA[id].kirp=0;
 if(anim){anim.t=Math.min(1,anim.t+dt/(anim.sure||1.6));const k=anim.t*anim.t*(3-2*anim.t);camera.position.lerpVectors(anim.p0,anim.p1,k);controls.target.lerpVectors(anim.t0,anim.t1,k);camera.lookAt(controls.target);if(anim.t>=1){const f=anim.son;anim=null;if(f)f()}}
 else if(mode=='tur'){tourA+=dt*.09;const r=270;camera.position.lerp(tmp.set(-85+Math.cos(tourA)*r,95+45*Math.sin(tourA*1.7),-285+Math.sin(tourA)*r),Math.min(1,dt*1.5));camera.lookAt(controls.target)}
 else if(mode=='yuru'){const f=(keys.KeyW||keys.ArrowUp?1:0)-(keys.KeyS||keys.ArrowDown?1:0),s=(keys.KeyD||keys.ArrowRight?1:0)-(keys.KeyA||keys.ArrowLeft?1:0),v=(keys.ShiftLeft?14:6)*dt;
  const dx=(Math.sin(yaw)*f+Math.cos(yaw)*s)*v,dz=(-Math.cos(yaw)*f+Math.sin(yaw)*s)*v,ok=(x,z)=>inPoly(x,-z,bound)&&!towerBoxes.some(b=>x>b[0]-.5&&x<b[2]+.5&&-z>b[1]-.5&&-z<b[3]+.5);
  if(ok(camera.position.x+dx,camera.position.z))camera.position.x+=dx;if(ok(camera.position.x,camera.position.z+dz))camera.position.z+=dz;
  camera.lookAt(tmp.set(Math.sin(yaw)*Math.cos(pit),Math.sin(pit),-Math.cos(yaw)*Math.cos(pit)).add(camera.position))}
 else if(mode=='orbit')controls.update();
 for(const c of movers){c.t=(c.t+c.d*dt*.012+1)%1;route.getPointAt(c.t,tmp);const q=route.getTangentAt(c.t);c.g.rotation.y=Math.atan2(q.x,q.z);c.g.position.set(tmp.x+q.z*3*c.d,0,tmp.z-q.x*3*c.d)}
 sky.position.copy(camera.position);
 renderer.render(scene,camera);
 for(const k in IS){const o=IS[k];tmp.copy(o.p).project(camera);const g=!o.arka&&tmp.z<1&&Math.abs(tmp.x)<1.15&&Math.abs(tmp.y)<1.25;o.d.style.visibility=g?'visible':'hidden';if(g)o.d.style.transform=`translate(${((tmp.x+1)/2*innerWidth).toFixed(1)}px,${((1-tmp.y)/2*innerHeight).toFixed(1)}px) translate(-50%,${o.k=='ust'?'-100%':o.k=='alt'?'3px':'-50%'})`}
 arkaKontrol();for(const[,e]of ETL){tmp.copy(e.p).project(camera);const g=!e.arka&&tmp.z<1&&Math.abs(tmp.x)<1.15&&Math.abs(tmp.y)<1.25;e.d.style.visibility=g?'visible':'hidden';if(g)e.d.style.transform=`translate(${((tmp.x+1)/2*innerWidth).toFixed(1)}px,${((1-tmp.y)/2*innerHeight).toFixed(1)}px) translate(-50%,-100%)`}
 for(const id in SAHA){const S=SAHA[id];if(!S.et||S.et.hidden)continue;tmp.copy(S.p).project(camera);const g=tmp.z<1&&Math.abs(tmp.x)<1.15&&Math.abs(tmp.y)<1.25;S.et.style.visibility=g?'visible':'hidden';if(g)S.et.style.transform=`translate(${((tmp.x+1)/2*innerWidth).toFixed(1)}px,${((1-tmp.y)/2*innerHeight).toFixed(1)}px) translate(-50%,-100%)`}
 for(const o of KET){tmp.copy(o.p).project(camera);const g=tmp.z<1&&Math.abs(tmp.x)<1.15&&Math.abs(tmp.y)<1.25;o.d.style.visibility=g?'visible':'hidden';if(g)o.d.style.transform=`translate(${((tmp.x+1)/2*innerWidth).toFixed(1)}px,${((1-tmp.y)/2*innerHeight).toFixed(1)}px) translate(-50%,-100%)`}
 for(const id in ET){const o=ET[id];tmp.copy(o.p).project(camera);const g=tmp.z<1&&Math.abs(tmp.x)<1.15&&Math.abs(tmp.y)<1.25;o.d.style.visibility=g?'visible':'hidden';if(g)o.d.style.transform=`translate(${((tmp.x+1)/2*innerWidth).toFixed(1)}px,${((1-tmp.y)/2*innerHeight).toFixed(1)}px) translate(-50%,-100%)`}
});
/* saat gerçek zamanı izler; sürgüyle elle değiştirilirse 5 dk sonra gerçek saate döner */
let saatElle=0;const gercekSaat=()=>{const d=new Date();return d.getHours()+d.getMinutes()/60+d.getSeconds()/3600};
const saatCanli=(zorla)=>{if(!zorla&&Date.now()-saatElle<5*6e4)return;const t=gercekSaat();saat.value=t;setTime(t);HV.hemiBaz=hemi.intensity};
saat.addEventListener('input',()=>{saatElle=Date.now()});saatCanli(true);setInterval(saatCanli,60000);try{const ph=parent.document.documentElement,tvK=()=>document.body.classList.toggle('tv',ph.classList.contains('tvb'));tvK();new MutationObserver(tvK).observe(ph,{attributes:true,attributeFilter:['class']})}catch(e){}
go('foto');ust('g3ModelHazir');{const b=$('oto');if(b){b.onclick=e=>{e.stopPropagation();otoAyarla(!OTO.on)};otoAyarla(OTO.on)}}HV.hemiBaz=hemi.intensity;havaGetir();setInterval(havaGetir,15*6e4);
