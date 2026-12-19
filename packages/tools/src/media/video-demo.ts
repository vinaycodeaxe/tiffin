import { DEMO_CHIME, DEMO_NOTIFICATION } from '../lib/video-edit';

export const DEMO_SIZE = { width: 640, height: 360 };
export const DEMO_SECONDS = 4;

/** A fictional request console. Nothing is captured from the screen, camera or microphone. */
export function drawDemo(g: OffscreenCanvasRenderingContext2D, at: number) {
	function rect(color: string, x: number, y: number, w: number, h: number, radius = 5) {
		g.fillStyle = color;
		g.beginPath();
		g.roundRect(x, y, w, h, radius);
		g.fill();
	}
	const ink = '#22213d';
	const accent = '#6548dc';
	const failed = at >= 3;
	g.fillStyle = '#e0dcfc';
	g.fillRect(0, 0, DEMO_SIZE.width, DEMO_SIZE.height);
	rect('#ffffff', 24, 22, 592, 316, 14);
	for (let i = 0; i < 3; i++) rect(['#eb776c', '#efbc52', '#40bc97'][i]!, 42 + 17 * i, 37, 10, 10);
	rect('#f3f2f8', 116, 32, 404, 21, 10);
	g.fillStyle = ink;
	g.font = '14px monospace';
	g.fillText('build.example.invalid / 042', 164, 47);
	rect(ink, 40, 66, 560, 202, 10);
	g.font = 'bold 20px monospace';
	g.fillStyle = '#dbd5ff';
	g.fillText('> POST /build/042', 58, 103);
	g.fillStyle = failed ? '#ff9783' : '#72edc0';
	g.fillText(failed ? '< HTTP 500' : '< HTTP 202', 58, 139);
	for (let i = 0; i < 4; i++) {
		rect('#615887', 60, 161 + 22 * i, 42, 9);
		rect('#a099c7', 114, 161 + 22 * i, [266, 175, 362, 202][i]!, 9);
	}
	rect('#eceaf8', 42, 293, 370, 12);
	rect(failed ? '#d94d45' : accent, 42, 293, 370 * Math.min(1, (at + 0.1) / 3), 12);
	rect(accent, 448, 281, 148, 40, 10);
	g.fillStyle = '#fff';
	g.fillText('POST', 498, 308);

	const { left, top, width, height } = DEMO_NOTIFICATION.box;
	if (at < DEMO_NOTIFICATION.end) {
		rect('#fff1bf', left, top, width, height, 12);
		rect('#f7b13a', left + 12, top + 20, 44, 44, 22);
		g.fillStyle = ink;
		g.fillText('M', left + 28, top + 49);
		g.fillText('Mira Demo', left + 68, top + 35);
		g.font = '16px monospace';
		g.fillText('mira@example.invalid', left + 68, top + 60);
	}

	const t = Math.min(1, at / 3);
	g.save();
	g.translate(150 + 382 * t, 180 + 124 * t);
	if (at >= 3 && at < 3.3) rect('#ffda6a', -14, -14, 28, 28, 14);
	g.beginPath();
	g.moveTo(0, 0);
	g.lineTo(6, 24);
	g.lineTo(11, 14);
	g.lineTo(22, 12);
	g.closePath();
	g.fillStyle = ink;
	g.fill();
	g.lineWidth = 2;
	g.strokeStyle = 'white';
	g.stroke();
	g.restore();
}

/** A soft two-note notification and a separate click tone outside the example mute. */
export function demoSound(at: number) {
	function note(start: number, hz: number) {
		const t = at - start;
		return t > 0 && t < 0.3 ? 0.09 * Math.sin(Math.PI * t / 0.3) ** 2 * Math.sin(2 * Math.PI * hz * t) : 0;
	}
	return note(DEMO_CHIME.start + 0.1, 523) + note(DEMO_CHIME.start + 0.45, 659) + note(3, 330);
}
