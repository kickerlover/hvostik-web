import {checkSize} from './file-store.js';

const bad=()=>new Error('Не удалось прочитать файл. Выберите целый JPEG, PNG или PDF. Можно сохранить только текст.');
const sizeCheck=(w,h)=>{
  if (!w || !h || w*h>42_000_000 || w>16384 || h>16384) throw new Error('Снимок слишком большой для просмотра. Уменьшите разрешение или сохраните только текст.');
};
export function sniff(data) {
  const magic=(start,...values)=>values.every((v,i)=>data[start+i]===v);
  const bytes=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const len=data.byteLength;
  if (len>40 && magic(0,137,80,78,71,13,10,26,10) && magic(12,73,72,68,82) && magic(len-8,73,69,78,68,174,66,96,130)) {
    sizeCheck(bytes.getUint32(16),bytes.getUint32(20));
    return 'png';
  }
  if (len>16 && magic(0,255,216,255) && magic(len-2,255,217)) {
    let i=2;
    while (i+8<len && data[i]===255) {
      while(data[i]===255) ++i;
      const marker=data[i++];
      if (marker===218||i+7>=len) break;
      const size=bytes.getUint16(i);
      if (size<2 || i+size>len) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
        sizeCheck(bytes.getUint16(i+5),bytes.getUint16(i+3));
        return 'jpeg';
      }
      i+=size;
    }
  }
  if (magic(0,37,80,68,70,45) && /%%EOF\s*$/.test(new TextDecoder().decode(data.slice(-1024)))) return 'pdf';
  throw bad();
}
export async function picture(blob) {
  try {
    if (typeof createImageBitmap==='function') return await createImageBitmap(blob,{imageOrientation:'from-image'});
    const img=new Image(),url=URL.createObjectURL(blob);
    try {img.src=url;await img.decode();return img;} finally {URL.revokeObjectURL(url);}
  } catch {throw bad();}
}
export function canvasBlob(canvas,quality=.89) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(bad()),'image/jpeg',quality));
}
export function drawCrop(image,canvas,{rotate=0,zoom=1,x=50,y=50}={},max=2600) {
  const [width,height]=rotate%180?[image.height,image.width]:[image.width,image.height];
  const k=Math.min(1,max*zoom/Math.max(width,height));
  canvas.width=Math.max(1,Math.floor(width*k/zoom));
  canvas.height=Math.max(1,Math.floor(height*k/zoom));
  const ctx=canvas.getContext('2d',{alpha:false});
  if (!ctx) throw bad();
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.translate(width*k/2-(width*k-canvas.width)*x/100,height*k/2-(height*k-canvas.height)*y/100);
  ctx.rotate(rotate*Math.PI/180);
  ctx.scale(k,k);
  ctx.drawImage(image,-image.width/2,-image.height/2);
  ctx.restore();
  return canvas;
}
export async function imageCopy(image,settings,max) {
  const canvas=document.createElement('canvas');
  drawCrop(image,canvas,settings,max);
  try {return await canvasBlob(canvas);} finally {canvas.width=canvas.height=1;}
}

let pdfEngine;
export async function pdfLib() {
  if (!pdfEngine) {
    pdfEngine=await import('./vendor/pdfjs/pdf.min.js');
    pdfEngine.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.min.js';
  }
  return pdfEngine;
}
// Не встраиваем файл как HTML, не следуем по ссылкам, не загружаем
// внешние шрифты. Отдельно проверяем текст и прикреплённое содержимое.
export async function readPdf(input,{alive=()=>true,max=20,render=true,onPage=()=>{}}={}) {
  const pdf=await pdfLib();
  const task=pdf.getDocument({data:input,stopAtErrors:true,isEvalSupported:false,useWasm:false,
    disableFontFace:true,useSystemFonts:true,enableXfa:false,disableAutoFetch:true,disableStream:true,
    enableHWA:false,maxImageSize:42_000_000,canvasMaxAreaInBytes:16_000_000,verbosity:0});
  let error;
  try {
    const doc=await task.promise;
    if (doc.numPages<1 || doc.numPages>max) {
      error=new Error('В PDF больше '+max+' страниц. Выберите меньший файл или только текст.');
      throw error;
    }
    const attachments=await doc.getAttachments();
    let extras=!!Object.keys(attachments||{}).length || !!(await doc.hasJSActions());
    const pages=[];
    for (let i=1;i<=doc.numPages;i++) {
      if (!alive()) throw bad();
      onPage(i,doc.numPages);
      const page=await doc.getPage(i);
      const content=await page.getTextContent();
      const text=content.items.map(x=>(x.str||'')+(x.hasEOL?'\n':' ')).join('').trim();
      const annotations=await page.getAnnotations();
      if (annotations.some(a=>a.file||a.attachment||a.actions||a.subtype==='FileAttachment')) extras=true;
      const original=page.getViewport({scale:1});
      let blob;
      if (render) {
        const viewport=page.getViewport({scale:Math.min(3,1240/Math.max(original.width,original.height))});
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
        await page.render({canvasContext:canvas.getContext('2d'),viewport,annotationMode:pdf.AnnotationMode.DISABLE}).promise;
        blob=await canvasBlob(canvas);
        canvas.width=canvas.height=1;
      }
      pages.push({text,blob,width:original.width,height:original.height});
      page.cleanup();
    }
    return {pages,extras};
  } catch (e) {
    throw error||new Error(e?.name==='PasswordException'?'Файл защищён паролем. Выберите доступную копию или только текст.':'PDF повреждён или не поддерживается. Можно сохранить выбранный текст.');
  } finally {await task.destroy().catch(()=>{});}
}
export async function inspectFile(file,options={}) {
  checkSize(file.size);
  const input=new Uint8Array(await file.arrayBuffer());
  const type=sniff(input);
  if (type==='pdf') return {type,...await readPdf(input,options)};
  const image=await picture(new Blob([input],{type:'image/'+type}));
  sizeCheck(image.width,image.height);
  return {type,image,pages:[{}]};
}
