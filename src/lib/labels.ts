import type {RecordRow} from '../api'

/** Text printed beside the QR code: name or asset tag, SKU and size. */
export const labelText=(r:RecordRow)=>[r.data.name||r.data.tag,r.data.sku,r.data.size].filter(Boolean).join(' · ')

/** Printable 75×46 mm PDF label. The QR code holds the record id, which scanning resolves (items, locations and assets). */
export async function printLabel(id:string,name:string){
 const qr=await import('qrcode'),{jsPDF}=await import('jspdf')
 const pdf=new jsPDF({unit:'mm',format:[75,46],orientation:'landscape'})
 pdf.addImage(await qr.toDataURL(id),'PNG',5,4,34,34);pdf.setFontSize(10);pdf.text(pdf.splitTextToSize(name,31),40,12);pdf.save('inventory-label.pdf')
}
