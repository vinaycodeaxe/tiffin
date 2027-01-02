/** The public half of an Ed25519 key (RFC 8032, section 5.1.5), also in browsers that don't know this kind. */
import { base64ToBytes } from '../../lib/codec';
import { write, type Bytes } from '../der';

/** A private key of this kind is 32 random bytes. */
export async function ed25519Public(seed: Uint8Array): Promise<Bytes> {
	try {
		const file = write.sequence(write.integer(0), write.sequence(write.oid('1.3.101.112')), write.octets(write.octets(seed)));
		const key = await crypto.subtle.importKey('pkcs8', file, 'Ed25519', true, ['sign']);
		const { x = '' } = await crypto.subtle.exportKey('jwk', key);
		return base64ToBytes(x.replace(/-/g, '+').replace(/_/g, '/')).slice();
	} catch {
		return calculated(seed);
	}
}

const P = 2n ** 255n - 19n;
const mod = (n: bigint) => ((n % P) + P) % P;
function power(base: bigint, exponent: bigint): bigint {
	let result = 1n;
	for (let b = mod(base), e = exponent; e; e >>= 1n, b = (b * b) % P) if (e & 1n) result = (result * b) % P;
	return result;
}
const D = mod(-121665n * power(121666n, P - 2n));
const number = (bytes: Uint8Array) => BigInt(`0x${[...bytes].reverse().map((b) => b.toString(16).padStart(2, '0')).join('')}`);

export async function calculated(seed: Uint8Array): Promise<Bytes> {
	const secret = new Uint8Array(await crypto.subtle.digest('SHA-512', seed.slice())).slice(0, 32);
	secret[0]! &= 248;
	secret[31] = (secret[31]! & 127) | 64;
	// Points as x/z, y/z, z and xy/z, so that there's only one division, at the end.
	type Point = [x: bigint, y: bigint, z: bigint, t: bigint];
	const add = ([x1, y1, z1, t1]: Point, [x2, y2, z2, t2]: Point): Point => {
		const [a, b, c, d] = [mod((y1 - x1) * (y2 - x2)), mod((y1 + x1) * (y2 + x2)), mod(2n * t1 * t2 * D), mod(2n * z1 * z2)];
		const [e, f, g, h] = [b - a, d - c, d + c, b + a];
		return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
	};
	const gx = 0x216936d3cd6e53fec0a4e231fdd6dc5c692cc7609525a7b2c9562d608f25d51an;
	const gy = mod(4n * power(5n, P - 2n));
	let sum: Point = [0n, 1n, 1n, 0n];
	let double: Point = [gx, gy, 1n, mod(gx * gy)];
	for (let n = number(secret); n; n >>= 1n, double = add(double, double)) if (n & 1n) sum = add(sum, double);
	const inverse = power(sum[2], P - 2n);
	const [x, y] = [mod(sum[0] * inverse), mod(sum[1] * inverse)];
	const bytes = Uint8Array.from({ length: 32 }, (_, i) => Number((y >> BigInt(i * 8)) & 255n));
	bytes[31]! |= Number(x & 1n) << 7;
	return bytes;
}
