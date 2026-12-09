import { createHash } from 'crypto';

// ה-Strapi המשותף של יוצאים לחירות — רשימת המשתמשים המאוחדת לכל האתרים.
export const STRAPI_URL = 'https://api.gofreeil.com';

export interface StrapiUser {
	id: number;
	username: string;
	email: string;
	// שדות שם אפשריים — רק אם ה-Strapi המשותף שומר שם אמיתי (לא מובטחים)
	name?: string;
	displayName?: string;
	firstname?: string;
	lastname?: string;
	/** תמונת הפרופיל: קישור (Google/Facebook) או data:image שהועלה ידנית בקהילה */
	avatar_url?: string | null;
}

/**
 * האם המחרוזת היא מזהה־מכונה של ספק OAuth (google_1164…, facebook_123…) ולא שם אמיתי.
 * ה-Strapi המשותף יוצר למשתמשי OAuth username בצורת "<provider>_<id>" — אסור להציג אותו.
 */
export function isMachineUsername(name: string): boolean {
	return /^[a-z][a-z0-9]*[_-]\d{5,}$/i.test(name.trim());
}

/** בוחר את השם האמיתי הטוב ביותר שקיים על רשומת ה-Strapi (username כברירת מחדל) */
export function bestStrapiName(u: Partial<StrapiUser>): string {
	const full = [u.firstname, u.lastname].filter(Boolean).join(' ').trim();
	return (u.name || u.displayName || full || u.username || '').trim();
}

/**
 * שם תצוגה ידידותי: שם אמיתי אם קיים; אחרת נגזר מהאימייל (החלק שלפני ה-@).
 * לעולם לא מחזיר מזהה־מכונה כמו google_1164… .
 */
export function friendlyName(rawName: string | null | undefined, email: string | null | undefined): string {
	const name = (rawName ?? '').trim();
	if (name && !name.includes('@') && !isMachineUsername(name)) return name;
	const local = (email ?? '').split('@')[0] ?? '';
	if (!local) return '';
	return local
		.split(/[._-]+/)
		.filter(Boolean)
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(' ');
}

/** קריאת ערך עוגייה מתוך כותרת Cookie גולמית */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(';')) {
		const idx = part.indexOf('=');
		if (idx === -1) continue;
		if (part.slice(0, idx).trim() === name) {
			return decodeURIComponent(part.slice(idx + 1).trim());
		}
	}
	return null;
}

const TIMEOUT_MS = 8000;

/**
 * כישלון בקריאה ל-Strapi המשותף, עם הסטטוס וההודעה של Strapi עצמו — כדי שאפשר יהיה
 * להבחין בין "האימייל תפוס", "הסיסמה שגויה", "יותר מדי ניסיונות" ו"השרת לא ענה"
 * (בלי זה כל כשל נראה למשתמש כמו "אימייל או סיסמה שגויים").
 * ההודעות של Strapi לא כוללות את הערכים ששלחנו, ולכן בטוח לרשום אותן ביומן.
 */
export class StrapiAuthError extends Error {
	/** 0 = אין תשובה בכלל (רשת, או שהזמן הקצוב נגמר) */
	status: number;
	strapiMessage: string;
	constructor(op: string, status: number, bodyText: string) {
		let msg = '';
		try {
			msg = String(JSON.parse(bodyText)?.error?.message ?? '');
		} catch {
			msg = bodyText.slice(0, 200);
		}
		super(`${op} → ${status}: ${msg || bodyText.slice(0, 200)}`);
		this.name = 'StrapiAuthError';
		this.status = status;
		this.strapiMessage = msg;
	}
	/** "Email or Username are already taken" — Strapi לא מפרט איזה מהשניים */
	get isTaken() {
		return /already taken/i.test(this.strapiMessage);
	}
	get isUnconfirmed() {
		return /not confirmed/i.test(this.strapiMessage);
	}
	get isBlocked() {
		return /blocked/i.test(this.strapiMessage);
	}
	get isRateLimited() {
		return this.status === 429;
	}
	/** תקלה תשתיתית (רשת/5xx), לא אשמת המשתמש */
	get isServerIssue() {
		return this.status === 0 || this.status >= 500;
	}
}

async function strapiPost(op: string, path: string, body: unknown): Promise<Response> {
	let res: Response;
	try {
		res = await fetch(STRAPI_URL + path, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (e) {
		throw new StrapiAuthError(op, 0, e instanceof Error ? e.message : String(e));
	}
	if (!res.ok) throw new StrapiAuthError(op, res.status, await res.text().catch(() => ''));
	return res;
}

export type LoginFailure = 'credentials' | 'unconfirmed' | 'blocked' | 'rate' | 'server';

/** מסווג כישלון כניסה לפי מה ש-Strapi ענה (או לא ענה) */
export function loginFailureKind(e: unknown): LoginFailure {
	if (!(e instanceof StrapiAuthError)) return 'server';
	if (e.isUnconfirmed) return 'unconfirmed';
	if (e.isBlocked) return 'blocked';
	if (e.isRateLimited) return 'rate';
	// סיסמה/אימייל שגויים: Strapi עונה 400. כל השאר (401/403/5xx/אין תשובה) — תקלה בשרת
	return e.status === 400 ? 'credentials' : 'server';
}

/** לוגין מול ה-Strapi המשותף */
export async function strapiLogin(identifier: string, password: string): Promise<{ jwt: string; user: StrapiUser }> {
	const res = await strapiPost('login', '/api/auth/local', { identifier, password });
	return res.json();
}

/**
 * הרשמה ל-Strapi המשותף. כשאישור אימייל מופעל אצלו התשובה חוזרת בלי jwt
 * (המשתמש נוצר ומחכה לאישור במייל).
 */
export async function strapiRegister(username: string, email: string, password: string): Promise<{ jwt?: string; user: StrapiUser }> {
	const res = await strapiPost('register', '/api/auth/local/register', { username, email, password });
	return res.json();
}

/** שליחה חוזרת של מייל אישור החשבון. Strapi עונה 400 כשכבר אושר או שהמשתמש חסום */
export async function strapiSendConfirmation(email: string): Promise<void> {
	await strapiPost('send-confirmation', '/api/auth/send-email-confirmation', { email });
}

/** אימות JWT מול ה-Strapi המשותף (משמש את כניסת ה-SSO) */
export async function getStrapiMe(jwt: string): Promise<StrapiUser | null> {
	if (!jwt) return null;
	try {
		const res = await fetch(STRAPI_URL + '/api/users/me', {
			headers: { Authorization: `Bearer ${jwt}` },
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		if (!res.ok) return null;
		return (await res.json()) as StrapiUser;
	} catch {
		return null;
	}
}

/**
 * כמו getStrapiMe, אבל מבדיל בין "הטוקן מת/לא תקין" (me=null) לבין "Strapi לא ענה"
 * (down=true). כניסת SSO שנכשלת בגלל תקלה לא צריכה להגיד למשתמש "אין לך חשבון".
 */
export async function probeStrapiMe(jwt: string): Promise<{ me: StrapiUser | null; down: boolean }> {
	if (!jwt) return { me: null, down: false };
	try {
		const res = await fetch(STRAPI_URL + '/api/users/me', {
			headers: { Authorization: `Bearer ${jwt}` },
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		if (res.ok) return { me: (await res.json()) as StrapiUser, down: false };
		return { me: null, down: res.status >= 500 || res.status === 429 };
	} catch {
		return { me: null, down: true };
	}
}

/**
 * מחזיר JWT של ה-Strapi המשותף למשתמש OAuth (Google/Facebook) — יוצר חשבון
 * דטרמיניסטי לפי stableId, כך שאותו משתמש יזוהה תמיד ברשימה המאוחדת.
 */
export async function getOrCreateStrapiJwt(email: string | null | undefined, stableId: string, secret: string): Promise<string | null> {
	if (!email) return null;
	const password = createHash('sha256').update(stableId + secret).digest('hex').slice(0, 32);
	const username = (email.split('@')[0] || stableId).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 24) + '_' + stableId.slice(-4);
	try {
		const { jwt } = await strapiLogin(email, password);
		return jwt;
	} catch (loginErr) {
		// הכניסה נכשלת כרגיל אצל משתמש חדש (אין עדיין חשבון) — ממשיכים להרשמה
		try {
			const { jwt } = await strapiRegister(username, email, password);
			return jwt ?? null;
		} catch (regErr) {
			// בלי JWT של Strapi המשתמש נכנס לאתר אבל לא מזוהה ברשת. לא מפילים את הכניסה, אבל רושמים למה
			const e = regErr instanceof StrapiAuthError ? regErr : null;
			console.warn(
				'[auth-log]',
				JSON.stringify({
					reason: 'oauth-strapi-link-failed',
					login: loginErr instanceof StrapiAuthError ? loginErr.status : null,
					register: e?.status ?? null,
					strapi: e?.strapiMessage.slice(0, 120) ?? null
				})
			);
			return null;
		}
	}
}
