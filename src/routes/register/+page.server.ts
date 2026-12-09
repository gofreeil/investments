import { redirect, fail } from '@sveltejs/kit';
import { StrapiAuthError, strapiSendConfirmation } from '$lib/server/strapiAuth';
import { registerAccount } from '$lib/server/register';
import { cleanEmail, cleanName, emailProblem, passwordProblem } from '$lib/formUtils';
import type { PageServerLoad, Actions } from './$types';
import { oauthEnabled } from '../../auth';

export const prerender = false;

export const load: PageServerLoad = async ({ locals, url }) => {
	const session = await locals.auth();
	const redirectTo = url.searchParams.get('redirect') ?? '/';
	if (session?.user) throw redirect(302, redirectTo);
	// כפתור Google/Facebook מוצג רק אם הספק באמת מוגדר (מפתחות ב-env)
	// email: מילוי מראש מדף ההתחברות ("לא קיבלתי מייל אישור")
	return { redirectTo, oauth: oauthEnabled, email: cleanEmail(url.searchParams.get('email')) };
};

export const actions: Actions = {
	// חייב שם (לא default): SvelteKit אוסר default לצד action בשם (resend)
	register: async ({ request }) => {
		const form = await request.formData();
		// קלט מודבק מנוקה ומותאם במקום להידחות: תווים סמויים, רווחים, שם ארוך מ-255
		const name = cleanName(form.get('name'));
		const email = cleanEmail(form.get('email'));
		const password = String(form.get('password') ?? '');
		// מה שמוחזר למסך כדי שלא יאבד מילוי. הסיסמה לעולם לא חוזרת
		const values = { name, email };

		const emailMsg = emailProblem(email);
		if (emailMsg) return fail(400, { error: emailMsg, field: 'email', values });
		const passwordMsg = passwordProblem(password);
		if (passwordMsg) return fail(400, { error: passwordMsg, field: 'password', values });

		const result = await registerAccount({ name, email, password });
		if (!result.ok) {
			const status = result.kind === 'rate' ? 429 : result.kind === 'server' ? 503 : result.kind === 'exists' ? 409 : 400;
			return fail(status, { error: result.message, field: result.field, exists: result.kind === 'exists', values });
		}
		// הצלחה — הלקוח יבצע signIn('credentials') עם אותם פרטים (או יציג "אשרו במייל")
		return { success: true, needsConfirm: result.needsConfirm, mailFailed: Boolean(result.mailFailed), existing: result.existing, email };
	},

	/** שליחה חוזרת של מייל האישור — למי שהמייל לא הגיע אליו */
	resend: async ({ request }) => {
		const email = cleanEmail((await request.formData()).get('email'));
		if (emailProblem(email)) return fail(400, { resendError: 'כתובת האימייל לא תקינה — חזרו להרשמה והקלידו אותה מחדש.', email });
		try {
			await strapiSendConfirmation(email);
			return { resent: true, email };
		} catch (e) {
			const err = e instanceof StrapiAuthError ? e : null;
			// "Already confirmed" — אין מה לשלוח, אפשר להתחבר
			if (err && !err.isServerIssue && !err.isRateLimited && /already confirmed/i.test(err.strapiMessage)) {
				return { resent: true, alreadyConfirmed: true, email };
			}
			console.warn('[register] resend confirmation failed', JSON.stringify({ status: err?.status ?? null, strapi: err?.strapiMessage.slice(0, 120) ?? null }));
			const error = err?.isRateLimited
				? 'ביקשתם יותר מדי פעמים. נסו שוב בעוד כמה דקות.'
				: 'שליחת המייל נכשלה כרגע. נסו שוב בעוד רגע, ואם זה חוזר — כתבו לאדמין בוואטסאפ.';
			return fail(err?.isRateLimited ? 429 : 503, { resendError: error, email });
		}
	}
};
