// ============================================================
// formUtils.ts — כלי קלט משותפים לטפסי ההרשמה, ההתחברות והשחזור ("טפסים סלחניים").
//
// הכלל: לא חוסמים משתמש על קלט לא חוקי. מתאימים ושומרים (מנקים תווים סמויים
// שמגיעים מהדבקה, חותכים לאורך שהמאגר מקבל), ורק כשחייבים לעצור אומרים
// איזה שדה ומה לעשות. בטוח לשימוש גם בדפדפן וגם בשרת (בלי תלות ב-SvelteKit).
//
// מגבלות המאגר (Strapi המשותף, community-backend):
//   • עמודת string = varchar(255). ערך ארוך יותר לא נדחה בצורה מסודרת: המסד
//     נכשל ו-Strapi מחזיר 500 גנרי, והחשבון כולו לא נוצר בגלל שדה אחד.
//   • username: מינימום 3 תווים ויחיד (unique) — "דן" או "גל" נדחים.
//   • password: מינימום 6 תווים, ועד 72 בתים ("Password must be less than 73 bytes").
// ============================================================

/** עמודת string ב-Strapi/Postgres = varchar(255) */
export const STRING_MAX = 255;
/** אורך מרבי של כתובת אימייל (RFC 5321); השרת המשותף דוחה יותר */
export const EMAIL_MAX = 254;
export const PASSWORD_MIN = 6;
/** bcrypt חותך אחרי 72 בתים, ו-Strapi דוחה סיסמה ארוכה מזה */
export const PASSWORD_MAX_BYTES = 72;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** תווי כיווניות ורוחב-אפס שמגיעים מהדבקה (וואטסאפ, אקסל) ומשבשים שם/אימייל בלי שרואים */
const INVISIBLE = /[­​-‏‪-‮⁠-⁯﻿]/g;
const NOT_EMAIL = '\\s@<>"“”,;:()\\[\\]';
const EMAIL_IN_TEXT = new RegExp(`[^${NOT_EMAIL}]+@[^${NOT_EMAIL}]+`);

/** @returns מספר הבתים של המחרוזת ב-UTF-8 (אות עברית = 2) */
export function utf8Bytes(s: string): number {
	return new TextEncoder().encode(s).length;
}

/** חותך ל-max תווים (לפי code points, בלי לפצל אימוג'י) */
export function clip(s: string, max: number): string {
	const chars = Array.from(s);
	return chars.length <= max ? s : chars.slice(0, max).join('');
}

/**
 * אימייל נקי מהקלט: בלי תווים סמויים, מחלץ את הכתובת מתוך טקסט מודבק
 * ("שם <a@b.com>", "mailto:a@b.com"), בלי נקודה בסוף, באותיות קטנות.
 */
export function cleanEmail(raw: unknown): string {
	const s = String(raw ?? '').replace(INVISIBLE, '').trim();
	const hit = s.match(EMAIL_IN_TEXT);
	return (hit ? hit[0] : s).replace(/\.+$/, '').toLowerCase();
}

/** שם תצוגה: בלי תווים סמויים/בקרה, רווחים מכווצים, חתוך ל-255 תווים */
export function cleanName(raw: unknown, max = STRING_MAX): string {
	const s = String(raw ?? '')
		.replace(INVISIBLE, '')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001F\u007F]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return clip(s, max);
}

/** @returns הודעה בעברית פשוטה על מה שחסר/שגוי באימייל, או '' כשהוא תקין */
export function emailProblem(email: string): string {
	if (!email) return 'חסר אימייל — הקלידו את כתובת האימייל שלכם.';
	if (email.length > EMAIL_MAX) return 'כתובת האימייל ארוכה מדי. בדקו שהעתקתם רק את הכתובת עצמה.';
	if (!EMAIL_RE.test(email)) {
		return 'כתובת האימייל לא נראית תקינה — היא צריכה להיראות כמו name@gmail.com. בדקו שהקלדתם אותה נכון.';
	}
	return '';
}

/** @returns הודעה בעברית פשוטה על מה שחסר/שגוי בסיסמה חדשה, או '' כשהיא תקינה */
export function passwordProblem(pw: string): string {
	if (!pw) return 'חסרה סיסמה — בחרו סיסמה של 6 תווים לפחות.';
	if (pw.length < PASSWORD_MIN) return 'הסיסמה קצרה מדי — צריך לפחות 6 תווים.';
	if (utf8Bytes(pw) > PASSWORD_MAX_BYTES) {
		return 'הסיסמה ארוכה מדי — קצרו אותה (עד 72 תווים באנגלית, או כ-36 אותיות בעברית).';
	}
	return '';
}

/**
 * הודעה לפי סיבת כישלון ההתחברות. הקודים מגיעים מהשרת (auth.ts → CodedSignin),
 * חוץ מ-'network' שנקבע בדפדפן כשהבקשה עצמה לא הגיעה.
 */
export function authFailureText(kind: string | null | undefined): string {
	switch (kind) {
		case 'credentials':
			return 'אימייל או סיסמה שגויים.';
		case 'unconfirmed':
			return 'החשבון עוד לא אושר במייל. פתחו את מייל האישור שנשלח אליכם בהרשמה (בדקו גם בספאם) ולחצו על הקישור שבו.';
		case 'blocked':
			return 'החשבון הזה חסום. כתבו לאדמין בוואטסאפ ונבדוק.';
		case 'rate':
			return 'יותר מדי ניסיונות כניסה. המתינו כמה דקות ונסו שוב, או בקשו קישור לבחירת סיסמה חדשה.';
		case 'server':
			return 'שרת ההתחברות לא ענה כרגע. זו לא טעות שלכם — נסו שוב בעוד רגע.';
		case 'network':
			return 'הבקשה לא הגיעה לשרת (אין חיבור). בדקו את האינטרנט ונסו שוב — מה שהקלדתם נשאר בטופס.';
		default:
			return 'ההתחברות נכשלה. נסו שוב, ואם זה חוזר — כתבו לאדמין בוואטסאפ.';
	}
}

/**
 * גולל אל תיבת המשוב שליד הכפתור (למרכז המסך) כדי שהמשתמש יראה מה קרה.
 * שגיאה שנכתבה בראש הדף, או מחוץ למסך, נראית כמו "לחצתי ולא קרה כלום".
 * לקרוא אחרי `await tick()` — התיבה נוצרת רק אחרי עדכון המצב.
 */
export function revealFeedback(id: string): void {
	if (typeof document === 'undefined') return;
	document.getElementById(id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
