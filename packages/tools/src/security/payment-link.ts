/** Payment requests in links and QR codes: UPI's own, and the codes that shops in many countries print (EMVCo, as in Bharat QR). */
import { readUpi } from '../lib/upi';

export interface PaymentRequest {
	/** UPI ID of whoever gets the money. Empty when the code has none. */
	to: string;
	name: string;
	/** In this currency. 0 leaves it to the person who pays. */
	amount: number;
	currency: string;
	/** An amount that isn't a plain number, as written. */
	asks: string;
	note: string;
	/** It's about a permission to take money again and again (AutoPay). */
	isRepeating: boolean;
	/** When that permission ends, as YYYY-MM-DD. */
	until: string;
	/** The code itself says that it's a person who gets the money, not a business. */
	isPerson: boolean;
}

/** UPI apps have their own names for the same thing: gpay://upi/pay, phonepe://pay. Android wraps it into intent://…#Intent;scheme=upi;end. */
const UPI = /^(?:upi|gpay|tez|phonepe|ppe|paytmmp|paytm|bhim|credpay|cred|mobikwik|amazonpay|upiglobal):\/\/(?:upi\/|cash_wallet)?(pay|mandate)\/?\?(.*)$/is;
const INTENT = /^intent:\/\/(?:upi\/)?(pay|mandate)\/?\?([^#]*)#Intent;/i;

/** One that exists. Codes can have anything in this place. */
const isDate = (iso: string) => /^\d{4}-\d\d-\d\d$/.test(iso) && !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso);
function fromUpi(text: string): PaymentRequest | undefined {
	const [, action = '', query = ''] = INTENT.exec(text) ?? UPI.exec(text) ?? [];
	if (!action) return undefined;
	// The specification lets a lone % stand for a space.
	const plain = query.replace(/#.*$/s, '').replace(/%(?![\da-f]{2})/gi, '%20');
	const pay = readUpi(`upi://pay?${plain}`);
	const values = new URLSearchParams(plain);
	const get = (key: string) => values.get(key)?.trim() ?? '';
	const end = get('validityend').replace(/^(\d{2})(\d{2})(\d{4})$/, '$3-$2-$1');
	return {
		to: pay?.vpa ?? '', name: pay?.name ?? get('pn'), amount: pay?.amount ?? 0, currency: 'INR', asks: pay?.asks ?? '', note: pay?.note ?? get('tn'),
		isRepeating: action.toLowerCase() === 'mandate' && get('recur').toUpperCase() !== 'ONETIME',
		until: isDate(end) ? end : '',
		isPerson: get('mc') === '0000'
	};
}

/** Numbers of currencies (ISO 4217) in countries that use these codes. */
const CURRENCIES: Record<string, string> = { '036': 'AUD', '050': 'BDT', '116': 'KHR', '144': 'LKR', '156': 'CNY', '344': 'HKD', '356': 'INR', '360': 'IDR', '392': 'JPY', '410': 'KRW', '418': 'LAK', '458': 'MYR', '524': 'NPR', '586': 'PKR', '608': 'PHP', '682': 'SAR', '702': 'SGD', '704': 'VND', '764': 'THB', '784': 'AED', '826': 'GBP', '840': 'USD', '901': 'TWD', '978': 'EUR', '986': 'BRL' };

/** Fields one after the other, each with a number, its length and its text. */
function fieldsOf(text: string): Map<string, string> | undefined {
	const fields = new Map<string, string>();
	for (let at = 0; at < text.length; ) {
		const [, id, length] = /^(\d{2})(\d{2})/.exec(text.slice(at, at + 4)) ?? [];
		if (!id || at + 4 + Number(length) > text.length) return undefined;
		fields.set(id, text.slice(at + 4, (at += 4 + Number(length))));
	}
	return fields;
}
/** CRC-16/CCITT-FALSE, which ends every such code. */
function checksum(text: string): string {
	let crc = 0xffff;
	for (const byte of new TextEncoder().encode(text)) {
		crc ^= byte << 8;
		for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
	}
	return crc.toString(16).toUpperCase().padStart(4, '0');
}
function fromShopCode(text: string): PaymentRequest | undefined {
	if (!/^000201\d{4}/.test(text) || text.slice(-4).toUpperCase() !== checksum(text.slice(0, -4))) return undefined;
	const fields = fieldsOf(text);
	if (!fields) return undefined;
	const accounts = Array.from({ length: 26 }, (_, i) => fieldsOf(fields.get(String(26 + i)) ?? ''));
	// RuPay's number stands for UPI in Bharat QR.
	const upi = accounts.find((account) => account?.get('00')?.toUpperCase() === 'A000000524')?.get('01') ?? '';
	const amount = fields.get('54') ?? '';
	const isPlain = /^\d+(?:\.\d+)?$/.test(amount);
	return {
		to: upi, name: fields.get('59') ?? '', amount: isPlain ? Number(amount) : 0, currency: CURRENCIES[fields.get('53') ?? ''] ?? '', asks: isPlain ? '' : amount,
		note: fieldsOf(fields.get('62') ?? '')?.get('08') ?? '', isRepeating: false, until: '',
		// In other countries, 0000 only means that no kind of shop was given.
		isPerson: !!upi && fields.get('52') === '0000'
	};
}

/** What a link or code asks somebody to pay, or nothing if it's about something else. */
export const paymentIn = (text: string): PaymentRequest | undefined => fromUpi(text.trim()) ?? fromShopCode(text.trim());
