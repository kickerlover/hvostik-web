// Небольшой локальный редактор страниц отчёта. Вход — только строки
// проверенного просмотра и выбранные заново закодированные JPEG.
// Индивидуальная Unicode-карта сохраняет поиск по кириллице в читалках.
const encoder=new TextEncoder();
const encode=s=>encoder.encode(s);
const asBytes=value=>typeof value==='string'?encode(value):value;
const hex=value=>value.toString(16).padStart(4,'0');
const fmt=n=>Number(n.toFixed(2));
function concat(parts) {
  const size=parts.reduce((n,part)=>n+part.length,0);
  const bytes=new Uint8Array(size);
  let p=0;
  for(const part of parts){bytes.set(part,p);p+=part.length;}
  return bytes;
}
function pdfObjects() {
  const objects=[null];
  const add=body=>objects.push(asBytes(body))-1;
  const stream=(dictionary,content)=>{
    const data=asBytes(content);
    return add(concat([encode('<< '+dictionary+' /Length '+data.length+' >>\nstream\n'),data,encode('\nendstream')]));
  };
  return {add,stream,fill:(id,s)=>{objects[id]=encode(s);},finish:root=>{
    const parts=[encode('%PDF-1.7\n%Хвостик\n')];
    let cursor=parts[0].length;
    const table=['0000000000 65535 f '];
    for(let i=1;i<objects.length;i++) {
      const first=encode(i+' 0 obj\n'),last=encode('\nendobj\n');
      table.push(String(cursor).padStart(10,'0')+' 00000 n ');
      parts.push(first,objects[i],last);
      cursor+=first.length+objects[i].length+last.length;
    }
    parts.push(encode('xref\n0 '+objects.length+'\n'+table.join('\n')+'\ntrailer\n<< /Size '+objects.length+
      ' /Root '+root+' 0 R >>\nstartxref\n'+cursor+'\n%%EOF\n'));
    return new Blob(parts,{type:'application/pdf'});
  }};
}
// Обе локальные гарнитуры используют Unicode cmap format 4 и горизонтальную
// метрику. На вход этой функции никогда не попадает пользовательский файл.
export function embeddedFont(font,name) {
  const buf=new DataView(font.buffer,font.byteOffset,font.byteLength);
  const u16=i=>buf.getUint16(i),s16=i=>buf.getInt16(i),u32=i=>buf.getUint32(i);
  const tables={};
  for(let i=0;i<u16(4);i++) {
    const pos=12+16*i;
    tables[String.fromCharCode(...font.subarray(pos,pos+4))]=u32(pos+8);
  }
  const {hmtx,hhea,cmap,head}=tables;
  const upm=u16(head+18),unit=n=>Math.round(n*1000/upm);
  const glyphs=new Map(), codes=new Map();
  for(let t=0;t<u16(cmap+2);t++) {
    const loc=cmap+u32(cmap+8+8*t);
    if(u16(loc)!==4) continue;
    const count=u16(loc+6)/2;
    for(let i=0;i<count;i++) {
      const r=loc+14+2*i;
      const end=u16(r),start=u16(r+count*2+2),delta=s16(r+count*4+2),p=r+count*6+2,offset=u16(p);
      for(let code=start;code<=end&&code<65535;code++) {
        const gid=offset?u16(p+offset+2*(code-start)):code;
        if(gid) glyphs.set(code,(gid+delta)&65535);
      }
    }
    break;
  }
  if(!glyphs.has(1072)) throw new Error('В шрифте нет кириллицы.');
  const symbol=ch=>{
    const unicode=ch.codePointAt(0);
    if (!codes.has(unicode)) {
      const gid=glyphs.get(unicode)||glyphs.get(9633)||glyphs.get(63);
      const width=unit(u16(hmtx+4*Math.min(gid,u16(hhea+34)-1)));
      const dest=Array.from({length:ch.length},(_,i)=>hex(ch.charCodeAt(i))).join('');
      codes.set(unicode,{cid:codes.size+1,gid,width,dest});
    }
    return codes.get(unicode);
  };
  return {
    width:(text,size)=>[...text].reduce((w,ch)=>w+symbol(ch).width,0)*size/1000,
    content:text=>[...text].map(ch=>hex(symbol(ch).cid)).join(''),
    attach(pdf) {
      const list=[...codes.values()];
      const mapping=new Uint8Array(2+list.length*2);
      const entries=[];
      for(const {cid,gid,dest} of list) {
        mapping[cid*2]=gid>>8;mapping[cid*2+1]=gid&255;
        entries.push('<'+hex(cid)+'> <'+dest+'>');
      }
      const parts=[];
      while(entries.length) {
        const rows=entries.splice(0,100);
        parts.push(rows.length+' beginbfchar\n'+rows.join('\n')+'\nendbfchar');
      }
      const unicode=pdf.stream('',`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /HvostikUnicode def /CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${parts.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end end`);
      const data=pdf.stream('/Length1 '+font.length,font);
      const bounds=[36,38,40,42].map(i=>unit(s16(head+i))).join(' ');
      const desc=pdf.add(`<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${bounds}]
        /ItalicAngle 0 /Ascent ${unit(s16(hhea+4))} /Descent ${unit(s16(hhea+6))} /CapHeight 710 /StemV 90 /FontFile2 ${data} 0 R >>`);
      const gids=pdf.stream('',mapping);
      const children=pdf.add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name}
        /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>
        /FontDescriptor ${desc} 0 R /CIDToGIDMap ${gids} 0 R /W [1 [${list.map(g=>g.width).join(' ')}]] >>`);
      return pdf.add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${children} 0 R] /ToUnicode ${unicode} 0 R >>`);
    }
  };
}
function wrap(text,font,size,max) {
  const out=[];
  for(const para of String(text).replace(/\r/g,'').split('\n')) {
    let line='';
    for(const word of para.replace(/\s+/gu,' ').trim().split(' ')) {
      const proposed=line?line+' '+word:word;
      if (font.width(proposed,size)<=max) {line=proposed;continue;}
      if (line) out.push(line);
      line='';
      for(const ch of word) {
        if (font.width(line+ch,size)>max) {out.push(line);line='';}
        line+=ch;
      }
    }
    out.push(line);
  }
  return out;
}
async function loadFont(name) {
  const response=await fetch('/vendor/golos/'+name+'.ttf',{credentials:'omit'});
  if(!response.ok) throw new Error('font');
  return embeddedFont(new Uint8Array(await response.arrayBuffer()),name);
}
export async function makePdf(view,images=[]) {
  const pdf=pdfObjects();
  const [regular,bold]=await Promise.all([loadFont('Golos-Regular'),loadFont('Golos-Semibold')]);
  const pages=[];
  let page,y;
  const green='0.121 0.239 0.184',dark='0.09 0.1 0.09',muted='0.31 0.34 0.31';
  const write=(text,size=11,weight=false,x=44,baseline=y,color=dark)=>{
    const font=weight?bold:regular;
    page.commands.push(`BT ${color} rg /${weight?'B':'R'} ${size} Tf 1 0 0 1 ${fmt(x)} ${fmt(842-baseline)} Tm <${font.content(text)}> Tj ET`);
  };
  const rect=(x,top,w,h,color)=>page.commands.push(`${color} rg ${x} ${842-top-h} ${w} ${h} re f`);
  const next=()=>{
    page={commands:[],photos:[]};pages.push(page);
    rect(0,0,595,99,green);
    write('Хвостик   /   К врачу',11,true,44,31,'0.84 0.95 0.36');
    write(view.date,10,false,376,31,'1 1 1');
    const size=Math.max(9,Math.min(20,Math.floor(502/bold.width(view.name,1))));
    write(view.name,size,true,44,60,'1 1 1');
    write(view.period,10,false,44,83,'1 1 1');
    y=128;
  };
  const heading=(title,continued=false)=>{
    if (y>725) next();
    write(title+(continued?' · продолжение':''),14,true,44,y,green);y+=22;
  };
  next();
  for(const notice of view.notes) {
    for(const line of wrap(notice,regular,10,507)) {
      if(y>765) next();
      write(line,10,false,44,y,muted);y+=15;
    }
  }
  y+=13;
  for(const section of view.sections) {
    heading(section.title);
    for(const row of section.rows) {
      const lines=wrap(row,regular,11,490);
      if (y>749 || (lines.length<8 && y+16*lines.length>777)) {next();heading(section.title,true);}
      rect(45,y-5,4,4,green);
      for(const line of lines) {
        if (y>770) {next();heading(section.title,true);}
        write(line,11,false,57,y);y+=16;
      }
      y+=6;
    }
    y+=10;
  }
  for(const photo of images) {
    if (y>380) next();
    heading(photo.caption);
    const bytes=new Uint8Array(await photo.blob.arrayBuffer());
    const ref=pdf.stream(`/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width ${photo.width} /Height ${photo.height} /Filter /DCTDecode`,bytes);
    const key='I'+page.photos.length;
    const k=Math.min(507/photo.width,(755-y)/photo.height,1),w=photo.width*k,h=photo.height*k;
    page.photos.push('/'+key+' '+ref+' 0 R');
    page.commands.push(`q ${fmt(w)} 0 0 ${fmt(h)} 44 ${fmt(842-y-h)} cm /${key} Do Q`);
    y+=h+28;
  }
  for(const [index,p] of pages.entries()) {
    page=p;
    rect(44,788,507,1,'0.8 0.81 0.78');
    write('Записи семьи · данные могут быть неполными',9,false,44,807,muted);
    write(`${index+1} / ${pages.length}`,9,true,483,807,muted);
  }
  const r=regular.attach(pdf),b=bold.attach(pdf),tree=pdf.add('');
  const ids=pages.map(p=>{
    const ref=pdf.stream('',p.commands.join('\n')+'\n');
    return pdf.add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 595 842] /Resources <<
      /Font << /R ${r} 0 R /B ${b} 0 R >> /XObject << ${p.photos.join(' ')} >> >> /Contents ${ref} 0 R >>`);
  });
  pdf.fill(tree,`<< /Type /Pages /Count ${pages.length} /Kids [${ids.map(id=>id+' 0 R').join(' ')}] >>`);
  return pdf.finish(pdf.add(`<< /Type /Catalog /Lang (ru-RU) /Pages ${tree} 0 R >>`));
}
