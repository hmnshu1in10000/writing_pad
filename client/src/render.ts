import { getStroke } from 'perfect-freehand';
import { Viewport } from './math';
import type { Point } from './math';

function getSvgPathFromStroke(stroke: number[][]) {
  if (!stroke.length) return "";
  const d = stroke.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...stroke[0], "Q"]
  );
  d.push("Z");
  return d.join(" ");
}

export function drawStroke(ctx: CanvasRenderingContext2D, points: Point[], tool: string, viewport: Viewport, strokeColor?: string) {
  if (points.length === 0) return;

  if (tool === 'pencil' || tool === 'glow') {
    const worldPoints = points.map(p => [p.x, p.y, p.pressure || 0.5]);
    const outline = getStroke(worldPoints, {
      size: tool === 'glow' ? 16 : 8,
      thinning: 0.5,
      smoothing: 0.5,
      streamline: 0.5,
    });
    
    const pathData = getSvgPathFromStroke(outline);
    if (!pathData) return;
    
    const path = new Path2D(pathData);
    
    ctx.save();
    ctx.translate(viewport.tx, viewport.ty);
    ctx.scale(viewport.scale, viewport.scale);
    
    if (tool === 'glow') {
      const now = Date.now();
      const blink = (Math.sin(now / 150) + 1) / 2;
      const alpha = 0.5 + 0.5 * blink;
      ctx.fillStyle = `rgba(167, 139, 250, ${alpha})`;
      ctx.shadowColor = `rgba(167, 139, 250, ${alpha})`;
      ctx.shadowBlur = 10 + 10 * blink;
    } else {
      ctx.fillStyle = strokeColor || '#000000';
      ctx.shadowBlur = 0;
    }
    
    ctx.fill(path);
    ctx.restore();
  } else if (tool === 'highlighter') {
    ctx.save();
    ctx.translate(viewport.tx, viewport.ty);
    ctx.scale(viewport.scale, viewport.scale);

    ctx.beginPath();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 30; // Native world scale width
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.4)'; // Yellow
    
    ctx.moveTo(points[0].x, points[0].y);
    if (points.length > 2) {
      for (let i = 1; i < points.length - 1; i++) {
        const xc = (points[i].x + points[i + 1].x) / 2;
        const yc = (points[i].y + points[i + 1].y) / 2;
        ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
      }
      ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
    } else if (points.length === 2) {
      ctx.lineTo(points[1].x, points[1].y);
    }
    ctx.shadowBlur = 0;
    ctx.stroke();
    ctx.restore();
  }
}
