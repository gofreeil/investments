<script lang="ts">
	import PasswordInput from '$lib/components/PasswordInput.svelte';
	import { signIn } from '@auth/sveltekit/client';
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { EMAIL_MAX, STRING_MAX, authFailureText, cleanEmail, emailProblem, passwordProblem, revealFeedback } from '$lib/formUtils';

	let { data, form } = $props();

	// ערכים חוזרים מהשרת (שליחה בלי JS, או כשל ולידציה) כדי שלא יאבד מילוי. הערך ההתחלתי בלבד, בכוונה
	// svelte-ignore state_referenced_locally
	let name = $state(form?.values?.name ?? '');
	// svelte-ignore state_referenced_locally
	let email = $state(form?.values?.email ?? data.email ?? '');
	let password = $state('');
	let loading = $state(false);
	let oauthLoading = $state<'google' | 'facebook' | null>(null);
	let formEl = $state<HTMLFormElement | null>(null);

	// form: הטופס | confirm: צריך לאשר במייל | created: החשבון נוצר אבל ההתחברות האוטומטית נכשלה
	let phase = $state<'form' | 'confirm' | 'created'>('form');
	/** המשוב ליד הכפתור: כל שגיאה (שלנו, של השרת, של הרשת) מוצגת כאן ולא בראש הדף */
	// svelte-ignore state_referenced_locally
	let feedback = $state<{ text: string; exists?: boolean } | null>(form?.error ? { text: form.error, exists: Boolean(form.exists) } : null);
	let createdError = $state('');
	let confirmInfo = $state({ email: '', mailFailed: false, existing: false });
	let resending = $state(false);
	let resendMsg = $state('');

	const NET_ERROR = 'הבקשה לא הגיעה לשרת (אין חיבור, או תקלה רגעית). מה שהקלדתם נשאר בטופס — נסו שוב.';
	const redirectTo = $derived(data.redirectTo || '/');
	const loginHref = $derived(`/login?redirect=${encodeURIComponent(redirectTo)}${cleanEmail(email) ? `&email=${encodeURIComponent(cleanEmail(email))}` : ''}`);
	const forgotHref = $derived(cleanEmail(email) ? `/forgot-password?email=${encodeURIComponent(cleanEmail(email))}` : '/forgot-password');

	const inputCls =
		'w-full rounded-xl border border-white/10 bg-[#1e293b] px-4 py-3 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none';

	// ב-Auth.js signIn של ספק OAuth הוא גם הרשמה וגם התחברות — אין צורך ב-endpoint נפרד
	async function oauth(provider: 'google' | 'facebook') {
		oauthLoading = provider;
		feedback = null;
		try {
			await signIn(provider, { callbackUrl: redirectTo });
		} catch {
			// הבקשה לא הגיעה: משחררים את הכפתור ומסבירים, במקום להשאיר אותו נעול
			oauthLoading = null;
			await showProblem(NET_ERROR);
		}
	}

	/** מציג הודעה ליד הכפתור, גולל אליה וממקד את השדה הרלוונטי */
	async function showProblem(text: string, field?: string, exists = false) {
		feedback = { text, exists };
		await tick();
		revealFeedback('register-feedback');
		if (field) formEl?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus({ preventScroll: true });
	}

	/** נרשם ב-Strapi המשותף — מתחברים אוטומטית. מחזיר true כשהדף עומד להתחלף */
	async function signInNow(): Promise<boolean> {
		createdError = '';
		try {
			const res = await signIn('credentials', {
				email: cleanEmail(email),
				password,
				redirect: false,
				callbackUrl: redirectTo
			});
			if (res?.error) {
				createdError = authFailureText(res.code || 'credentials');
				phase = 'created';
				return false;
			}
			window.location.href = redirectTo;
			return true;
		} catch {
			createdError = authFailureText('network');
			phase = 'created';
			return false;
		}
	}

	const submit: SubmitFunction = ({ cancel }) => {
		// שליחה כבר בדרך (Enter בשדה, לחיצה חוזרת) — לא שולחים שוב
		if (loading) return cancel();
		feedback = null;
		// בדיקה משלנו במקום הבועה של הדפדפן: בדפדפני-פנים של וואטסאפ/טלגרם היא לא מוצגת,
		// והלחיצה נראית כאילו לא עשתה כלום
		const emailMsg = emailProblem(cleanEmail(email));
		const passwordMsg = passwordProblem(password);
		if (emailMsg || passwordMsg) {
			showProblem(emailMsg || passwordMsg, emailMsg ? 'email' : 'password');
			return cancel();
		}
		loading = true;
		return async ({ result }) => {
			let leaving = false;
			try {
				// לא קוראים ל-update(): תוצאת שגיאה (רשת, 413, שרת שלא ענה) הייתה מרנדרת דף שגיאה
				// ומוחקת את הטופס. כל התוצאות מוצגות כאן, ליד הכפתור, והשדות נשארים מלאים.
				if (result.type === 'success') {
					const d = result.data as { needsConfirm?: boolean; mailFailed?: boolean; existing?: boolean; email?: string };
					if (d.needsConfirm) {
						confirmInfo = { email: d.email ?? cleanEmail(email), mailFailed: Boolean(d.mailFailed), existing: Boolean(d.existing) };
						phase = 'confirm';
					} else {
						leaving = await signInNow();
					}
				} else if (result.type === 'failure') {
					const d = result.data as { error?: string; field?: string; exists?: boolean } | undefined;
					await showProblem(d?.error || 'ההרשמה נכשלה. נסו שוב.', d?.field, Boolean(d?.exists));
				} else {
					await showProblem(NET_ERROR);
				}
			} finally {
				if (!leaving) loading = false;
			}
		};
	};

	const resend: SubmitFunction = () => {
		resending = true;
		resendMsg = '';
		return async ({ result }) => {
			try {
				if (result.type === 'success') {
					resendMsg = result.data?.alreadyConfirmed ? 'החשבון כבר אושר — אפשר להתחבר.' : '✓ נשלח שוב. בדקו גם בתיקיית הספאם.';
				} else if (result.type === 'failure') {
					resendMsg = String(result.data?.resendError ?? 'לא הצלחנו לשלוח. נסו שוב בעוד רגע.');
				} else {
					resendMsg = NET_ERROR;
				}
			} finally {
				resending = false;
			}
		};
	};
</script>

<svelte:head><title>הרשמה</title></svelte:head>

<div class="min-h-[80vh] flex items-center justify-center px-4 py-12" dir="rtl">
	<div class="w-full max-w-md rounded-3xl border border-white/10 bg-[#0f172a] p-8 shadow-2xl">
		{#if phase === 'confirm'}
			<div class="text-center">
				<div class="mb-3 text-5xl">📬</div>
				<h1 class="text-2xl font-black text-white">עוד צעד אחד</h1>
				<p class="mt-3 text-sm leading-relaxed text-gray-300">
					{confirmInfo.existing ? 'החשבון הזה כבר נוצר אצלנו, אבל עוד לא אושר.' : 'החשבון נוצר.'}
					{#if confirmInfo.mailFailed}
						מייל האישור לא יצא כרגע — לחצו "שלחו שוב" למטה.
					{:else}
						שלחנו מייל אישור אל <strong class="break-all text-amber-200" dir="ltr">{confirmInfo.email}</strong>. לחצו על הקישור שבו (בדקו גם בספאם), ואז התחברו.
					{/if}
				</p>
				<form method="POST" action="?/resend" use:enhance={resend} class="mt-5">
					<input type="hidden" name="email" value={confirmInfo.email} />
					<button
						type="submit"
						disabled={resending}
						class="w-full rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-bold text-gray-200 transition hover:bg-white/10 disabled:opacity-60"
					>
						{resending ? 'שולח…' : 'לא הגיע? שלחו שוב את מייל האישור'}
					</button>
				</form>
				{#if resendMsg}<p role="status" class="mt-3 text-sm text-amber-200">{resendMsg}</p>{/if}
				<a href={loginHref} class="mt-5 block text-sm font-bold text-purple-400 hover:text-purple-300">← להתחברות (אחרי האישור)</a>
			</div>
		{:else if phase === 'created'}
			<div id="register-created" class="text-center">
				<div class="mb-3 text-5xl">✅</div>
				<h1 class="text-2xl font-black text-white">החשבון נוצר</h1>
				<p class="mt-3 text-sm leading-relaxed text-gray-300">
					החשבון שלכם מוכן, אבל ההתחברות האוטומטית לא הצליחה. {createdError}
				</p>
				<button
					type="button"
					disabled={loading}
					onclick={async () => {
						loading = true;
						let leaving = false;
						try {
							leaving = await signInNow();
						} finally {
							if (!leaving) loading = false;
						}
					}}
					class="mt-5 w-full rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 px-4 py-3.5 font-bold text-white transition hover:from-blue-500 hover:to-purple-500 disabled:opacity-60"
				>
					{loading ? 'מתחבר...' : 'נסו להתחבר שוב'}
				</button>
				<a href={loginHref} class="mt-4 block text-sm font-bold text-purple-400 hover:text-purple-300">או התחברו בדף ההתחברות</a>
			</div>
		{:else}
			<div class="mb-6 text-center">
				<div class="mb-3 text-4xl">🕊️</div>
				<h1 class="text-2xl font-black text-white">הרשמה</h1>
				<p class="mt-1 text-sm text-gray-400">הצטרפו למערכת המאוחדת של יוצאים לחירות</p>
			</div>

			<!-- novalidate: את הבדיקה עושים אנחנו (ראו submit), כי בועת הדפדפן לא מוצגת בדפדפני-פנים -->
			<form
				bind:this={formEl}
				method="POST"
				action="?/register"
				novalidate
				use:enhance={submit}
				class="space-y-4"
			>
				<input
					name="name"
					bind:value={name}
					maxlength={STRING_MAX}
					autocomplete="name"
					placeholder="שם מלא (לא חובה)"
					class={inputCls}
				/>
				<input
					name="email"
					type="email"
					inputmode="email"
					autocapitalize="none"
					spellcheck="false"
					maxlength={EMAIL_MAX}
					bind:value={email}
					placeholder="אימייל"
					autocomplete="email"
					class={inputCls}
				/>
				<PasswordInput name="password" bind:value={password} placeholder="סיסמה (לפחות 6 תווים)" autocomplete="new-password" class={inputCls} />

				<!-- המשוב ליד הכפתור: שגיאה בראש הדף נראית כמו "לחצתי ולא קרה כלום" -->
				{#if feedback}
					<div id="register-feedback" role="alert" class="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-center text-sm text-red-400">
						<p class="font-bold">⚠️ ההרשמה עדיין לא הושלמה</p>
						<p class="mt-1 leading-relaxed">{feedback.text}</p>
						{#if feedback.exists}
							<div class="mt-3 flex flex-wrap justify-center gap-2">
								<a href={loginHref} class="rounded-full bg-purple-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-purple-500">התחברות</a>
								<a href={forgotHref} class="rounded-full border border-purple-400/50 px-4 py-1.5 text-xs font-bold text-purple-200 hover:bg-purple-500/20">שכחתי סיסמה</a>
							</div>
						{/if}
					</div>
				{/if}

				<button type="submit" disabled={loading}
					class="w-full rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 px-4 py-3.5 font-bold text-white transition hover:from-blue-500 hover:to-purple-500 disabled:opacity-60">
					{loading ? 'נרשם...' : 'הרשמה'}
				</button>
			</form>

			{#if data.oauth?.google || data.oauth?.facebook}
			<div class="my-5 flex items-center gap-3">
				<div class="h-px flex-1 bg-white/10"></div>
				<span class="text-xs text-gray-500">או</span>
				<div class="h-px flex-1 bg-white/10"></div>
			</div>
			{/if}

			{#if data.oauth?.google}
			<button
				type="button"
				onclick={() => oauth('google')}
				disabled={loading || oauthLoading !== null}
				class="mb-3 flex w-full items-center justify-center gap-3 rounded-2xl bg-white px-4 py-3 font-bold text-gray-900 transition hover:bg-gray-50 disabled:opacity-60"
			>
				<svg class="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
					<path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
					<path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
					<path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
					<path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
				</svg>
				המשך עם Google
			</button>
			{/if}
			{#if data.oauth?.facebook}
			<button
				type="button"
				onclick={() => oauth('facebook')}
				disabled={loading || oauthLoading !== null}
				class="mb-6 flex w-full items-center justify-center gap-3 rounded-2xl bg-[#1877F2] px-4 py-3 font-bold text-white transition hover:bg-[#166FE5] disabled:opacity-60"
			>
				<svg class="h-5 w-5" fill="white" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
				</svg>
				המשך עם Facebook
			</button>
			{/if}

			<p class="mt-6 text-center text-sm text-gray-400">
				כבר יש לכם חשבון?
				<a href={loginHref} class="font-bold text-purple-400 hover:text-purple-300">התחברות</a>
			</p>
		{/if}
	</div>
</div>
