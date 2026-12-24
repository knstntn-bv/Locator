// Coordinates are in the oriented source image, independent of screen size.
export interface Crop { x: number; y: number; size: number }
export function cropBounds(width: number, height: number, zoom: number, x=width/2, y=height/2): Crop {
  const size = Math.min(width,height) / Math.max(1,Math.min(4,zoom));
  const half = size / 2;
  return {
    x: Math.max(half, Math.min(width-half,x)),
    y: Math.max(half, Math.min(height-half,y)),
    size
  };
}

export const frameRatio = 0.86;
export function drawCrop(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop, preview: boolean) {
  const ctx = canvas.getContext('2d')!;
  const center = canvas.width/2;
  const radius = center * (preview ? frameRatio : 1);
  const scale = 2*radius/crop.size;
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.beginPath();
  ctx.arc(center,center,radius,0,Math.PI*2);
  if (!preview) ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image,center-crop.x*scale,center-crop.y*scale,image.width*scale,image.height*scale);
  if (preview) {
    ctx.strokeStyle = '#ffffffed';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.rect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = 'rgba(23,32,51,.57)';
    ctx.fill('evenodd');
  }
  ctx.restore();
}

export function exportCrop(image: ImageBitmap, crop: Crop): Promise<Blob> {
  const output = document.createElement('canvas');
  output.width = output.height = 512;
  drawCrop(output,image,crop,false);
  return new Promise((resolve,reject) => {
    output.toBlob(blob => blob ? resolve(blob) : reject(new Error('JPEG encoding failed')), 'image/jpeg', 0.91);
  });
}
