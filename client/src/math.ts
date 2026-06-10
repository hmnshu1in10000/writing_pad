export interface Point {
  x: number;
  y: number;
  pressure?: number;
}

export class Viewport {
  scale: number = 1;
  tx: number = 0;
  ty: number = 0;

  screenToWorld(x: number, y: number): Point {
    return {
      x: (x - this.tx) / this.scale,
      y: (y - this.ty) / this.scale
    };
  }

  worldToScreen(x: number, y: number): Point {
    return {
      x: (x * this.scale) + this.tx,
      y: (y * this.scale) + this.ty
    };
  }

  fitToScreen(wWidth: number, wHeight: number, screenW: number, screenH: number) {
    this.scale = Math.min(screenW / wWidth, screenH / wHeight) * 0.95; // 5% padding
    this.tx = (screenW - wWidth * this.scale) / 2;
    this.ty = (screenH - wHeight * this.scale) / 2;
  }
}
