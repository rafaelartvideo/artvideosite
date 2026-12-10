/** Validate the actual image bytes, not the storage HTTP Content-Type or filename. */
export function detectOrderPhotoMime(bytes: Uint8Array): string | null {
  const starts = (...prefix: number[]) => prefix.every((byte,index)=>bytes[index]===byte);
  const ascii = (offset:number,length:number) => String.fromCharCode(...bytes.subarray(offset,offset+length));
  if(starts(0xff,0xd8,0xff))return "image/jpeg";
  if(starts(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a))return "image/png";
  if(ascii(0,4)==="RIFF" && ascii(8,4)==="WEBP" && ["VP8 ","VP8L","VP8X"].includes(ascii(12,4)))return "image/webp";
  if(["GIF87a","GIF89a"].includes(ascii(0,6)))return "image/gif";
  if(starts(0x42,0x4d))return "image/bmp";
  if(ascii(4,4)==="ftyp"){
    const brands=[ascii(8,4)];
    for(let i=16;i+4<=bytes.length;i+=4)brands.push(ascii(i,4));
    if(brands.some(brand=>["avif","avis"].includes(brand)))return "image/avif";
    if(brands.some(brand=>["heic","heix","hevc","hevx","mif1","msf1"].includes(brand)))return "image/heif";
  }
  return null;
}
