const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
function crc32(buf){let c=0xffffffff;for(const b of buf){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^(0xedb88320&-(c&1));}return (c^0xffffffff)>>>0;}
function chunk(type,data){const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const t=Buffer.from(type);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([len,t,data,crc]);}
function png(size){
  const w=size,h=size;const rows=[];
  for(let y=0;y<h;y++){
    const row=Buffer.alloc(1+w*4);row[0]=0;
    for(let x=0;x<w;x++){
      const nx=(x+0.5)/w-0.5, ny=(y+0.5)/h-0.5;
      const dist=Math.hypot(nx,ny);
      const ang=Math.atan2(ny,nx);
      let r=11,g=18,b=32,a=255;
      const ring=(rad,th)=>Math.abs(dist-rad)<th;
      const onRing=ring(0.38,0.014)||ring(0.26,0.012)||ring(0.125,0.012);
      const cross=(Math.abs(nx)<0.008||Math.abs(ny)<0.008)&&dist>0.17&&dist<0.46;
      const sweep=Math.abs(nx)<0.008&&ny<0&&ny>-0.46;
      if(onRing||cross||sweep){r=77;g=227;b=193;}
      if(dist<0.035){r=77;g=227;b=193;}
      // red needle to NE
      const px=nx-0.14, py=ny+0.14;
      if(Math.abs(px+py)<0.012&&nx>0&&ny<0&&dist<0.44){r=255;g=122;b=106;}
      if(Math.hypot(nx-0.24,ny+0.24)<0.045){r=255;g=122;b=106;}
      const o=1+x*4;row[o]=r;row[o+1]=g;row[o+2]=b;row[o+3]=a;
    }
    rows.push(row);
  }
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.concat(rows))),chunk('IEND',Buffer.alloc(0))]);
}
for(const s of [192,512]) fs.writeFileSync(path.join(__dirname,'..','public','icons','icon-'+s+'.png'),png(s));
console.log('icons generated');
