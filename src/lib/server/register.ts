// ============================================================
// register.ts — הרשמה ל-Strapi המשותף בלי "ההרשמה נכשלה" גנרי.
//
// כל סיבת כישלון מקבלת הודעה ופעולה, והשדות האופציונליים לא מפילים את ההרשמה:
//   • שם קצר מ-3 תווים ("דן", "גל") נדחה אצל Strapi, ושם שכבר תפוס (יחיד!) נראה
//     אצלו כמו "האימייל תפוס". לכן שם משתמש תקין נגזר מהשם/האימייל, ובתפוס מנסים
//     פעם אחת עם מספר קטן בסופו. רק אם גם אז נכשל — האימייל הוא התפוס.
//   • 5xx או שרת שלא ענה: ניסיון חוזר אחד אחרי 1.5 שניות. ייתכן שהניסיון הראשון
//     כן יצר את החשבון — לכן "תפוס" אחרי כשל כזה נבדק בניסיון כניסה עם אותה סיסמה.
//   • אימייל שכבר רשום, והסיסמה נכונה: מחברים (זה מה שהמשתמש רצה). סיסמה אחרת:
//     אומרים שהאימייל רשום ומפנים להתחברות/שחזור. חשבון שלא אושר: שולחים שוב מייל אישור.
//   • כל כשל נרשם ביומן עם סיכום מה נשלח (אורכים וסטטוס, בלי אימייל/שם/סיסמה).
// ============================================================
import { StrapiAuthError, strapiLogin, strapiRegister, strapiSendConfirmation } from './strapiAuth';
import { cleanName, clip, passwordProblem } from '../formUtils';

/** משאיר מקום למספר שמוסיפים בסוף כשהשם תפוס, בתוך 255 התווים של העמודה */
const USERNAME_BASE_MAX = 240;
const MIN_USERNAME = 3;

export type RegisterField = 'name' | 'email' | 'password';

export type RegisterResult =
	| {
			ok: true;
			/** יש jwt = אפשר להתחבר מיד. אין = Strapi דורש אישור במייל קודם */
			jwt?: string;
			needsConfirm: boolean;
			/** החשבון כבר היה קיים (הסיסמה נכונה, או שחיכה לאישור) */
			existing: boolean;
			/** מייל האישור לא נשלח (אפשר לבקש שוב) */
			mailFailed?: boolean;
	  }
	| {
			ok: false;
			kind: 'exists' | 'name' | 'email' | 'password' | 'rate' | 'closed' | 'server' | 'unknown';
			message: string;
			field?: RegisterField;
	  };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const withNumber = (base: string) => `${clip(base, USERNAME_BASE_MAX)} ${1000 + Math.floor(Math.random() * 9000)}`;

/**
 * שם משתמש שהשרת מקבל: 3 תווים לפחות. שם קצר ("דן") מקבל מספר בסוף במקום להידחות,
 * ובלי שם בכלל — החלק שלפני ה-@ באימייל.
 */
export function pickUsername(name: string, email: string): string {
	if (Array.from(name).length >= MIN_USERNAME) return clip(name, USERNAME_BASE_MAX);
	if (name) return withNumber(name);
	const local = cleanName(email.split('@')[0]);
	return Array.from(local).length >= MIN_USERNAME ? clip(local, USERNAME_BASE_MAX) : withNumber(local || 'member');
}

/** סיכום מה נשלח, בלי תוכן אישי — רק אורכים, כדי שאפשר יהיה לשחזר כשל */
function logFailure(kind: string, e: StrapiAuthError | null, sent: { name: string; email: string; password: string; username: string }, retries: string[]) {
	console.warn(
		'[register] failed',
		JSON.stringify({
			kind,
			status: e?.status ?? null,
			strapi: e?.strapiMessage.slice(0, 160) ?? null,
			lens: { name: sent.name.length, username: sent.username.length, email: sent.email.length, password: sent.password.length },
			retries
		})
	);
}

/** האימייל כבר רשום (או שהניסיון הקודם יצר אותו): בודקים אם הסיסמה שהוקלדה מתאימה */
async function existingAccount(email: string, password: string): Promise<RegisterResult> {
	try {
		const { jwt } = await strapiLogin(email, password);
		return { ok: true, jwt, needsConfirm: false, existing: true };
	} catch (err) {
		if (err instanceof StrapiAuthError && err.isUnconfirmed) {
			// נרשם בעבר ולא אישר במייל: שולחים מייל חדש במקום להשאיר אותו תקוע
			const sent = await strapiSendConfirmation(email).then(
				() => true,
				() => false
			);
			return { ok: true, needsConfirm: true, existing: true, mailFailed: !sent };
		}
		return {
			ok: false,
			kind: 'exists',
			field: 'email',
			message: 'האימייל הזה כבר רשום אצלנו. התחברו, או בקשו קישור לבחירת סיסמה חדשה אם שכחתם אותה.'
		};
	}
}

export async function registerAccount(input: { name: string; email: string; password: string }): Promise<RegisterResult> {
	const { name, email, password } = input;
	let username = pickUsername(name, email);
	const retries: string[] = [];
	const sent = () => ({ name, email, password, username });

	const attempt = async () => {
		try {
			return { res: await strapiRegister(username, email, password), err: null };
		} catch (err) {
			if (err instanceof StrapiAuthError) return { res: null, err };
			throw err;
		}
	};

	let r = await attempt();

	// תקלת שרת / אין תשובה: ניסיון חוזר אחד (ייתכן שהראשון בכל זאת יצר את החשבון)
	if (r.err?.isServerIssue) {
		retries.push(`5xx(${r.err.status})`);
		console.warn('[register] strapi unavailable, retrying once:', r.err.message.slice(0, 120));
		await sleep(1500);
		r = await attempt();
	}

	// "תפוס": ייתכן ששם המשתמש (יחיד אצלם) ולא האימייל — מנסים פעם אחת עם מספר בסוף
	if (r.err?.isTaken) {
		retries.push('username-suffix');
		username = withNumber(username);
		r = await attempt();
	}

	if (r.res) {
		return { ok: true, jwt: r.res.jwt, needsConfirm: !r.res.jwt, existing: false };
	}

	const e = r.err as StrapiAuthError;
	const msg = e.strapiMessage;

	// גם אחרי שם חדש עדיין "תפוס" — האימייל רשום
	if (e.isTaken) {
		const result = await existingAccount(email, password);
		if (!result.ok) logFailure('exists', e, sent(), retries);
		return result;
	}

	logFailure(e.isServerIssue ? 'server' : e.isRateLimited ? 'rate' : 'rejected', e, sent(), retries);

	if (e.isRateLimited) {
		return { ok: false, kind: 'rate', message: 'יותר מדי ניסיונות הרשמה. המתינו כמה דקות ונסו שוב — מה שהקלדתם נשאר בטופס.' };
	}
	if (e.isServerIssue) {
		return { ok: false, kind: 'server', message: 'שרת ההרשמה לא ענה כרגע. זו לא טעות שלכם — מה שהקלדתם נשאר בטופס, נסו שוב בעוד רגע.' };
	}
	// החשבון נוצר, ורק מייל האישור לא יצא (Strapi מחזיר 400 אחרי היצירה)
	if (/sending confirmation email/i.test(msg)) {
		return { ok: true, needsConfirm: true, existing: false, mailFailed: true };
	}
	if (/disabled/i.test(msg)) {
		return {
			ok: false,
			kind: 'closed',
			message: 'ההרשמה עם אימייל וסיסמה סגורה כרגע. אפשר להיכנס עם Google או Facebook (אם הם מופיעים בדף), או לכתוב לאדמין.'
		};
	}
	if (/password/i.test(msg)) {
		return { ok: false, kind: 'password', field: 'password', message: passwordProblem(password) || 'הסיסמה לא התקבלה. נסו סיסמה אחרת.' };
	}
	if (/email/i.test(msg)) {
		return { ok: false, kind: 'email', field: 'email', message: 'כתובת האימייל לא התקבלה. בדקו אותה, או נסו כתובת אחרת.' };
	}
	if (/username/i.test(msg)) {
		return { ok: false, kind: 'name', field: 'name', message: 'השם לא התקבל. נסו שם אחר, או השאירו את השדה ריק.' };
	}
	return {
		ok: false,
		kind: 'unknown',
		message: 'ההרשמה נכשלה מסיבה שלא זיהינו. מה שהקלדתם נשאר בטופס — נסו שוב, ואם זה חוזר כתבו לאדמין בוואטסאפ.'
	};
}
