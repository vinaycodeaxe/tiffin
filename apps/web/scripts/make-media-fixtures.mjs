// Generates the small media fixtures in tests/media with Mediabunny in WebKit (which can encode
// H.264/AAC as well as VP9/Opus on macOS). Run once when the fixtures need to change:
//   node scripts/make-media-fixtures.mjs
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { webkit } from '@playwright/test';

const bundle = readFileSync(
	new URL(
		'../../../packages/tools/node_modules/mediabunny/dist/bundles/mediabunny.cjs',
		import.meta.url
	)
);
const server = createServer((req, res) => {
	if (req.url === '/m.js') return res.end(bundle);
	res.setHeader('content-type', 'text/html');
	res.end('<!doctype html><script src="/m.js"></script>');
}).listen(4198);

const browser = await webkit.launch();
const page = await browser.newPage();
await page.goto('http://localhost:4198/');

async function make(kind) {
	return page.evaluate(async (kind) => {
		const M = globalThis.Mediabunny;
		const mp4 = kind === 'mp4';
		const W = 320;
		const H = 240;
		const FPS = 24;
		const SECONDS = 1.25;
		const output = new M.Output({
			format: mp4 ? new M.Mp4OutputFormat({ fastStart: 'in-memory' }) : new M.WebMOutputFormat(),
			target: new M.BufferTarget()
		});
		const canvas = new OffscreenCanvas(W, H);
		const g = canvas.getContext('2d');
		const video = new M.CanvasSource(canvas, {
			codec: mp4 ? 'avc' : 'vp9',
			quality: new M.Quality({ bitrate: 700_000 }),
			keyFrameInterval: 0.5
		});
		output.addVideoTrack(video, { frameRate: FPS });
		const audio = new M.AudioSampleSource({
			codec: mp4 ? 'aac' : 'opus',
			quality: new M.Quality({ bitrate: 64_000 })
		});
		output.addAudioTrack(audio);
		await output.start();
		let seed = 7;
		const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
		const frames = Math.round(SECONDS * FPS);
		for (let i = 0; i < frames; i++) {
			const t = i / FPS;
			const grad = g.createLinearGradient(0, 0, W, H);
			grad.addColorStop(0, `hsl(${(i * 9) % 360} 70% 45%)`);
			grad.addColorStop(1, `hsl(${(i * 9 + 140) % 360} 70% 35%)`);
			g.fillStyle = grad;
			g.fillRect(0, 0, W, H);
			for (let k = 0; k < 120; k++) {
				g.fillStyle = `rgba(255,255,255,${rand() * 0.5})`;
				g.fillRect(rand() * W, rand() * H, 6, 6);
			}
			g.fillStyle = '#fff';
			g.font = 'bold 48px sans-serif';
			g.fillText(`${i}`, 20 + i * 3, 140);
			await video.add(t, 1 / FPS);
		}
		const rate = 48000;
		const n = Math.round(SECONDS * rate);
		const data = new Float32Array(n * 2);
		for (let i = 0; i < n; i++)
			data[i * 2] = data[i * 2 + 1] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate);
		const sample = new M.AudioSample({
			data,
			format: 'f32',
			numberOfChannels: 2,
			sampleRate: rate,
			timestamp: 0
		});
		await audio.add(sample);
		sample.close();
		video.close();
		audio.close();
		await output.finalize();
		return Array.from(new Uint8Array(output.target.buffer));
	}, kind);
}

for (const kind of ['mp4', 'webm']) {
	const bytes = Buffer.from(await make(kind));
	writeFileSync(`tests/media/clip.${kind}`, bytes);
	console.log(`tests/media/clip.${kind}: ${(bytes.length / 1024).toFixed(1)} KB`);
}

// A plain 16-bit WAV tone needs no encoder.
const rate = 22050;
const pcm = Buffer.alloc(rate * 2);
for (let i = 0; i < rate; i++)
	pcm.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 330 * i) / rate)), i * 2);
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + pcm.length, 4);
header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(rate, 24);
header.writeUInt32LE(rate * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(pcm.length, 40);
writeFileSync('tests/media/tone.wav', Buffer.concat([header, pcm]));
console.log(`tests/media/tone.wav: ${((44 + pcm.length) / 1024).toFixed(1)} KB`);

await browser.close();
server.close();
