import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { confirmPasswordReset, RecoveryError, SHARED_COOKIE, sharedCookieOptions } from '$lib/server/recovery';
import { passwordProblem } from '$lib/formUtils';

// האתר מוגדר כ-prerender גורף (+layout.ts); דפים עם actions חייבים להיות דינמיים.
export const prerender = false;

// אחרי שהסיסמה נקבעה המשתמש נכנס מיד: שותלים את העוגייה המשותפת gofreeil-auth
// (מחברת אותו גם בשאר אתרי הרשת) וממשיכים לגשר ה-SSO של האתר, שמקים את הסשן.
const AFTER_RESET = '/';

export const load: PageServerLoad = ({ url, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	return { code: (url.searchParams.get('code') || '').trim().slice(0, 400) };
};

const failReset = (status: number, error: string, expired = false) => fail(status, { error, expired });

export const actions: Actions = {
	default: async ({ request, url, cookies, fetch }) => {
		const form = await request.formData();
		const code = String(form.get('code') || '').trim();
		const password = String(form.get('password') || '');
		const confirm = String(form.get('confirm') || '');

		if (!code) return failReset(400, 'הקישור לא תקין.', true);
		// גם "ארוכה מדי" (Strapi דוחה מעל 72 בתים) — אחרת זה נראה כמו "הקישור פג תוקף"
		const passwordMsg = passwordProblem(password);
		if (passwordMsg) return failReset(400, passwordMsg);
		if (password !== confirm) return failReset(400, 'שתי הסיסמאות לא זהות. נסו שוב.');

		let jwt: string;
		try {
			jwt = await confirmPasswordReset(code, password, fetch);
		} catch (err) {
			const kind = err instanceof RecoveryError ? err.kind : 'unknown';
			// סיכום מה נשלח (אורכים בלבד — לא הקוד ולא הסיסמה), כדי שאפשר יהיה לברר "למה לא הצלחתי לאפס"
			console.warn('[reset-password] failed', JSON.stringify({ kind, codeLen: code.length, passwordLen: password.length }));
			if (kind === 'invalid') {
				return failReset(400, 'הקישור כבר נוצל או שפג תוקפו (הוא תקף לשעתיים).', true);
			}
			if (kind === 'rate') {
				return failReset(429, 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.');
			}
			return failReset(503, 'תקלה זמנית בשרת. נסו שוב בעוד רגע.');
		}

		cookies.set(SHARED_COOKIE, jwt, sharedCookieOptions(url));
		throw redirect(303, `/auth/community-callback?returnTo=${encodeURIComponent(AFTER_RESET)}`);
	}
};
