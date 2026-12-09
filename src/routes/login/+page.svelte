<script lang="ts">
	import FirstTimeTip from '$lib/components/FirstTimeTip.svelte';
	import PasswordInput from '$lib/components/PasswordInput.svelte';
	import { signIn } from '@auth/sveltekit/client';
	import { tick } from 'svelte';
	import { EMAIL_MAX, authFailureText, cleanEmail, emailProblem, revealFeedback } from '$lib/formUtils';

	let { data } = $props();

	// svelte-ignore state_referenced_locally
	let email = $state(data.email ?? '');
	let password = $state('');
	let loading = $state<'google' | 'facebook' | 'credentials' | 'sso' | null>(null);
	/** כישלון כניסה — מוצג ליד כפתור "התחבר" (kind = סיבה, ראו authFailureText) */
	let err = $state<{ text: string; kind: string } | null>(null);
	let formEl = $state<HTMLFormElement | null>(null);

	// האימייל שהוקלד נשלח לדף השחזור - לא צריך להקליד אותו פעמיים.
	// כפתור וואטסאפ לאדמין הרשת - למי שנתקע עם הסיסמה/הכניסה
	const waHref = $derived(`https://wa.me/${data.supportWa}?text=${encodeURIComponent('שלום, אני מתקשה להתחבר לחשבון שלי באתר. אשמח לעזרה.')}`);
	const forgotHref = $derived(
		email.includes('@') ? `/forgot-password?email=${encodeURIComponent(cleanEmail(email))}` : '/forgot-password'
	);
	const registerHref = $derived(
		`/register?redirect=${encodeURIComponent(data.redirectTo || '/')}${email.includes('@') ? `&email=${encodeURIComponent(cleanEmail(email))}` : ''}`
	);

	// כשל שהגיע בכתובת (?error=…&code=…) אחרי ניווט של Auth.js — לא מציגים "שגיאה" סתומה
	const urlError = $derived(
		data.error === 'CredentialsSignin'
			? authFailureText(data.code || 'credentials')
			: data.error
				? 'שגיאה בהתחברות. נסו שוב, או היכנסו עם אימייל וסיסמה.'
				: ''
	);

	/** מציג את הכישלון ליד הכפתור, גולל אליו וממקד את השדה הרלוונטי */
	async function showError(kind: string, field?: 'email' | 'password', text?: string) {
		err = { kind, text: text ?? authFailureText(kind) };
		await tick();
		revealFeedback('login-feedback');
		if (field) formEl?.querySelector<HTMLInputElement>(field === 'email' ? 'input[type="email"]' : '.pw input')?.focus({ preventScroll: true });
	}

	async function oauth(provider: 'google' | 'facebook') {
		loading = provider;
		err = null;
		try {
			await signIn(provider, { callbackUrl: data.redirectTo || '/' });
		} catch {
			// הבקשה לא הגיעה לשרת: משחררים את הכפתור ומסבירים, במקום להשאיר אותו נעול
			loading = null;
			await showError('network');
		}
	}

	async function credentials(e: Event) {
		e.preventDefault();
		if (loading) return;
		err = null;
		// בדיקה משלנו במקום הבועה של הדפדפן: בדפדפני-פנים של וואטסאפ/טלגרם היא לא מוצגת,
		// והלחיצה נראית כאילו לא עשתה כלום
		const em = cleanEmail(email);
		const emailMsg = emailProblem(em);
		if (emailMsg) return showError('input', 'email', emailMsg);
		if (!password) return showError('input', 'password', 'חסרה סיסמה — הקלידו את הסיסמה שלכם.');
		loading = 'credentials';
		let leaving = false;
		try {
			const res = await signIn('credentials', {
				email: em,
				password,
				redirect: false,
				callbackUrl: data.redirectTo || '/'
			});
			if (res?.error) {
				await showError(res.code || 'credentials');
			} else {
				leaving = true;
				window.location.href = data.redirectTo || '/';
			}
		} catch {
			// הבקשה לא הגיעה (רשת) או שהשרת ענה בדף שגיאה: הטופס נשאר מלא והכפתור חוזר לפעול
			await showError('network');
		} finally {
			if (!leaving) loading = null;
		}
	}

	// SSO: מפנים לקהילת "יוצאים לחירות", היא קובעת את העוגייה המשותפת gofreeil-auth
	// על .gofreeil.com ומחזירה ל-callback שמקים סשן דרך ספק gofreeil-sso.
	// מי שאין לו חשבון בקהילה לא מוחזר לכאן עם שגיאה: אתר הקהילה מציע לו שם
	// כניסה בלחיצה (Google/Facebook) ומחזיר אותו לכאן כבר מחובר.
	function communitySSO() {
		loading = 'sso';
		const callback = `${window.location.origin}/auth/community-callback?returnTo=${encodeURIComponent(data.redirectTo || '/')}`;
		window.location.href = `https://community.gofreeil.com/sso?callback=${encodeURIComponent(callback)}`;
	}

	// זוהה מראש לפי העוגייה המשותפת: אין צורך לעבור דרך אתר הקהילה, ה-callback
	// המקומי מקים סשן ישירות מהעוגייה.
	function continueAsCommunityUser() {
		loading = 'sso';
		window.location.href = `/auth/community-callback?returnTo=${encodeURIComponent(data.redirectTo || '/')}`;
	}
</script>

<svelte:head><title>התחברות</title></svelte:head>

<div class="min-h-[80vh] flex items-center justify-center px-4 py-12" dir="rtl">
	<div class="w-full max-w-md rounded-3xl border border-white/10 bg-[#0f172a] p-8 shadow-2xl">
		<div class="mb-6 text-center">
			<div class="mb-3 text-4xl">🕊️</div>
			<h1 class="text-2xl font-black text-white">התחברות</h1>
			<p class="mt-1 text-sm text-gray-400">התחברו לחשבון יוצאים לחירות שלכם</p>
		</div>

		<!-- כשל שהגיע בכתובת (אחרי ניווט של Auth.js). כשל של לחיצה על "התחבר" מוצג ליד הכפתור -->
		{#if urlError && !err}
			<div role="alert" class="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-center text-sm text-red-400">
				{urlError}
			</div>
		{/if}

		{#if data.ssoName}
			<!-- זוהה מראש דרך יוצאים לחירות (עוגייה משותפת חיה) -->
			<button
				type="button"
				onclick={continueAsCommunityUser}
				disabled={loading !== null}
				class="mb-2 flex w-full items-center justify-center gap-2 rounded-2xl login-grad px-4 py-3.5 font-bold text-white transition hover:brightness-110 disabled:opacity-60"
			>
				{#if loading === 'sso'}
					<span class="h-5 w-5 flex-shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white"></span>
				{:else}
					<span class="text-xl">🕊️</span>
				{/if}
				<span>המשך כ-{data.ssoName}</span>
			</button>
			<p class="mb-5 text-center text-xs leading-relaxed text-gray-500">
				זוהית דרך יוצאים לחירות. לא את/ה? אפשר להיכנס עם חשבון אחר למטה.
			</p>

			<div class="mb-5 flex items-center gap-3">
				<div class="h-px flex-1 bg-white/10"></div>
				<span class="text-xs text-gray-500">או</span>
				<div class="h-px flex-1 bg-white/10"></div>
			</div>
		{/if}

		<!-- משתמש חדש: בועה עם יד שמצביעה על כפתור Google — הכניסה היא גם ההרשמה -->
		{#if !data.ssoName && (data.oauth?.google || data.oauth?.facebook)}
			<FirstTimeTip text="פעם ראשונה כאן? כניסה עם Google או Facebook יוצרת לך חשבון בלחיצה אחת." />
		{/if}

		{#if data.oauth?.google}
		<button
			type="button"
			onclick={() => oauth('google')}
			disabled={loading !== null}
			class="mb-3 flex w-full items-center justify-center gap-3 rounded-2xl bg-white px-4 py-3 font-bold text-gray-900 transition hover:bg-gray-50 disabled:opacity-60"
		>
			{#if loading === 'google'}
				<span class="h-5 w-5 flex-shrink-0 animate-spin rounded-full border-2 border-gray-300 border-t-gray-800"></span>
			{:else}
				<svg class="h-5 w-5 flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
					<path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
					<path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
					<path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
					<path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
				</svg>
			{/if}
			המשך עם Google
		</button>
		{/if}
		{#if data.oauth?.facebook}
		<button
			type="button"
			onclick={() => oauth('facebook')}
			disabled={loading !== null}
			class="mb-3 flex w-full items-center justify-center gap-3 rounded-2xl bg-[#1877F2] px-4 py-3 font-bold text-white transition hover:bg-[#166FE5] disabled:opacity-60"
		>
			{#if loading === 'facebook'}
				<span class="h-5 w-5 flex-shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white"></span>
			{:else}
				<svg class="h-5 w-5 flex-shrink-0" fill="white" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
				</svg>
			{/if}
			המשך עם Facebook
		</button>
		{/if}

		{#if !data.ssoName}
			<!-- יוצאים לחירות (SSO) - אפשרות משנית למי שכבר יש לו חשבון באתר הקהילה.
			     חברי קבוצות הווצאפ בלי חשבון: הכפתור לא נכשל, אתר הקהילה מציע להם
			     כניסה עם Google/Facebook ומחזיר אותם לכאן מחוברים. -->
			<button
				type="button"
				onclick={communitySSO}
				disabled={loading !== null}
				class="mb-2 flex w-full items-center justify-center gap-2 rounded-2xl border border-purple-400/40 bg-purple-500/10 px-4 py-3 text-sm font-bold text-purple-100 transition hover:border-purple-400/60 hover:bg-purple-500/20 disabled:opacity-60"
			>
				{#if loading === 'sso'}
					<span class="h-4 w-4 flex-shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white"></span>
				{:else}
					<span class="text-lg">🕊️</span>
				{/if}
				<span>כניסה דרך קהילת יוצאים לחירות (חשבון קיים או קוד ב-SMS)</span>
			</button>
			<p class="mb-5 text-center text-xs leading-relaxed text-gray-500">
				חברות בקבוצות הווצאפ אינה חשבון באתר. אם עדיין אין לך חשבון, הכניסה עם Google או Facebook למעלה יוצרת אחד בלחיצה.
			</p>
		{/if}

		<div class="mb-5 flex items-center gap-3">
			<div class="h-px flex-1 bg-white/10"></div>
			<span class="text-xs text-gray-500">או</span>
			<div class="h-px flex-1 bg-white/10"></div>
		</div>

		<!-- novalidate: את הבדיקה עושים אנחנו (ראו credentials), כי בועת הדפדפן לא מוצגת בדפדפני-פנים -->
		<form bind:this={formEl} onsubmit={credentials} novalidate class="space-y-4">
			<input
				type="email"
				inputmode="email"
				autocapitalize="none"
				spellcheck="false"
				maxlength={EMAIL_MAX}
				bind:value={email}
				placeholder="אימייל"
				autocomplete="email"
				class="w-full rounded-xl border border-white/10 bg-[#1e293b] px-4 py-3 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
			/>
			<PasswordInput
				bind:value={password}
				placeholder="סיסמה"
				autocomplete="current-password"
				class="w-full rounded-xl border border-white/10 bg-[#1e293b] px-4 py-3 text-white placeholder-gray-500 focus:border-purple-500 focus:outline-none"
			/>
			<div class="-mt-2 text-left">
				<a href={forgotHref} class="text-sm text-purple-400 hover:text-purple-300">שכחתי סיסמה</a>
				<a href={waHref} target="_blank" rel="noopener noreferrer" class="ms-3 text-sm text-emerald-400 hover:text-emerald-300">💬 נתקלת בבעיה? כתבו לאדמין בוואטסאפ</a>
			</div>
			<!-- המשוב ליד הכפתור: שגיאה בראש הדף (מעל כפתורי Google/SSO) נראית כמו "לחצתי ולא קרה כלום" -->
			{#if err}
				<div id="login-feedback" role="alert" class="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-center text-sm text-red-400">
					<p class="font-bold">⚠️ ההתחברות לא הושלמה</p>
					<p class="mt-1 leading-relaxed">{err.text}</p>
					{#if err.kind !== 'input'}
					<ul class="mt-2 list-disc space-y-1 pr-5 text-right text-xs leading-relaxed text-gray-300">
						{#if err.kind === 'credentials'}
							<li>נרשמתם בעבר עם <strong>Google</strong> או <strong>Facebook</strong>? אז אין לכם סיסמה — היכנסו עם הכפתורים שלמעלה.</li>
							<li>שכחתם את הסיסמה? <a href={forgotHref} class="font-bold text-purple-300 underline">שלחו לי קישור לבחירת סיסמה חדשה</a></li>
						{:else if err.kind === 'unconfirmed'}
							<li>לא קיבלתם מייל? <a href={registerHref} class="font-bold text-purple-300 underline">הירשמו שוב עם אותו אימייל ואותה סיסמה</a> ונשלח אחד חדש.</li>
						{:else if err.kind === 'rate'}
							<li>או <a href={forgotHref} class="font-bold text-purple-300 underline">בקשו קישור לבחירת סיסמה חדשה</a> — זה לא נחסם.</li>
						{:else if err.kind === 'blocked'}
								<li><a href={waHref} target="_blank" rel="noopener noreferrer" class="font-bold text-emerald-300 underline">פתיחת וואטסאפ לאדמין</a></li>
							{:else if err.kind === 'server' || err.kind === 'network'}
							<li>אם זה חוזר — <a href={waHref} target="_blank" rel="noopener noreferrer" class="font-bold text-emerald-300 underline">כתבו לאדמין בוואטסאפ</a>.</li>
						{/if}
					</ul>
					{/if}
				</div>
			{/if}
			<button
				type="submit"
				disabled={loading === 'credentials'}
				class="w-full rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 px-4 py-3.5 font-bold text-white transition hover:from-blue-500 hover:to-purple-500 disabled:opacity-60"
			>
				{loading === 'credentials' ? 'מתחבר...' : 'התחבר'}
			</button>
		</form>

		<p class="mt-6 text-center text-sm text-gray-400">
			אין לכם חשבון?
			<a href={registerHref} class="font-bold text-purple-400 hover:text-purple-300">הרשמה</a>
		</p>
	</div>
</div>
