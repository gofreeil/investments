import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requestPasswordReset, RecoveryError } from '$lib/server/recovery';
import { cleanEmail, emailProblem } from '$lib/formUtils';

// האתר מוגדר כ-prerender גורף (+layout.ts); דפים עם actions חייבים להיות דינמיים.
export const prerender = false;

/** מילוי מראש כשמגיעים מדף ההתחברות עם האימייל שכבר הוקלד שם. */
export const load: PageServerLoad = ({ url, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	const email = cleanEmail(url.searchParams.get('email'));
	return { email: emailProblem(email) ? '' : email };
};

// מבנה אחיד לכל התשובות - כך הדף קורא sent/error/email בלי ענפים.
const reply = (sent: boolean, email: string, error = '') => ({ sent, email, error, at: sent ? Date.now() : 0 });

export const actions: Actions = {
	send: async ({ request, url, fetch }) => {
		const form = await request.formData();
		// קלט מודבק מנוקה (תווים סמויים, "שם <a@b.com>") במקום להידחות
		const email = cleanEmail(form.get('email'));
		const problem = emailProblem(email);
		if (problem) return fail(400, reply(false, email.slice(0, 254), problem));
		try {
			await requestPasswordReset(email, url.origin, fetch);
		} catch (err) {
			const kind = err instanceof RecoveryError ? err.kind : 'unknown';
			// סיכום מה נשלח (אורך בלבד, בלי הכתובת עצמה) כדי שאפשר יהיה לברר "למה לא הגיע מייל"
			console.warn('[forgot-password] failed', JSON.stringify({ kind, emailLen: email.length }));
			if (kind === 'rate') {
				return fail(429, reply(false, email, 'ביקשתם יותר מדי פעמים. נסו שוב בעוד כמה דקות.'));
			}
			// Strapi דחה את הכתובת עצמה (400 גם בלי resetUrl): חזרה על אותה כתובת לא תעזור
			if (kind === 'invalid') {
				return fail(400, reply(false, email, 'שרת המייל לא קיבל את הכתובת הזו. בדקו שהיא נכונה, ואם היא תקינה כתבו לאדמין בוואטסאפ.'));
			}
			return fail(503, reply(false, email, 'תקלה זמנית בשליחת המייל. נסו שוב בעוד רגע.'));
		}
		return reply(true, email);
	}
};
