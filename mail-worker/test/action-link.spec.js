import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { extractActionLink, extractTextActionLink } from '../../shared/action-link';
import { summarize } from '../src/service/mail-summary';

const parse = html => parseHTML('<html><body>' + html + '</body></html>').document;
const button = (url, label) => '<a href="' + url.replaceAll('&', '&amp;') + '">' + label + '</a>';

function checkBoth(subject, content, expected, text = '') {
	const [row] = summarize([{ subject, content, text, type: 0 }]);
	expect(row.actionLink).toEqual(expected);
	expect(extractActionLink(content, text, subject, parse)).toEqual(expected);
}

describe('action link classification in summaries and full messages', () => {
	it.each([
		['login', 'Your secure link to Example is here', 'Sign in', '/magic-link#example-abc%2F123%3D'],
		['login', 'Sign in to Example', 'Continue', '/passwordless/auth/demo-1234567890abcdef'],
		['login', 'Your one-time link', '继续', '/#/login?token=example%2Babc'],
		['login', 'Sign in', 'Continue', '/auth?mode=signIn&code=sample'],
		['verify', 'Confirm your email', 'Verify and sign in', '/auth/callback?token=example'],
		['verify', '验证电子邮箱', '验证邮箱', '/verify_email?lang=zh&key=example'],
		['reset', 'Reset your password', 'Confirm password reset', '/auth?mode=resetPassword&code=example'],
		['invite', 'Alex invited you to join the team', 'Accept invitation', '/invite?token=sample'],
		['security', 'Unusual sign-in activity', 'Verify your identity', '/recover?token=example'],
	])('recognizes %s from %s', (kind, subject, label, path) => {
		const url = 'https://example.test' + path;
		checkBoth(subject, button(url, label), { url, hostname: 'example.test', kind });
	});

	it('prefers a clear action over generic buttons and ignores hidden links, styles and comments', () => {
		const url = 'https://example.test/verify?code=sample';
		const wrong = button('https://other.test/verify?token=sample', 'Verify email');
		checkBoth('Verify email', '<section hidden>' + wrong + '</section><div style="display:none">' + wrong
			+ '</div><!--' + wrong + '--><style>' + wrong + '</style><script>' + wrong + '</script>'
			+ button('https://other.test/go?token=sample', 'Continue') + button(url, 'Verify email'),
			{ kind: 'verify', hostname: 'example.test', url });
	});

	it.each([
		['New message', 'Sign in', '/login'],
		['Your verification code is 123456', 'Login', '/login'],
		['Confirm your email', 'Cancel verification', '/verify?token=sample'],
		['Sign in', 'I didn’t request this sign in', '/login?token=sample'],
		['Sign in', 'Sign in', '/logout?next=/login&token=sample'],
		['Sign in', 'Sign in', '/login?action=cancel&token=sample'],
		['Verify email', 'Verify email', '/help/verify?token=sample'],
		['Verify email', 'Help', '/verify?token=sample'],
		['Confirm your email', 'Unsubscribe', '/unsubscribe/confirm?token=sample'],
		['Marketing', 'Accept the invite', '/invite?token=sample'],
		['Monthly update', 'Read more', '/designing-modern-software'],
	])('ignores %s / %s / %s', (subject, label, path) => {
		const url = 'https://example.test' + path;
		checkBoth(subject, button(url, label), null, label + ': ' + url);
	});

	it('excludes non-web URLs and misleading authority, never using an address from the visible label', () => {
		for (const href of ['mailto:info@example.test', 'javascript:void(0)', 'https://example.test@other.test/verify', '/verify']) {
			checkBoth('Verify email', button(href, 'Verify email'), null);
		}
		checkBoth('Verify email', button('https://example.test/', 'https://other.test/verify?token=sample'), null);
	});

	it('preserves nested query strings and fragments in plain text, without inheriting the previous link’s context', () => {
		const url = 'https://example.test/magic-link?next=%2Fa%3Fx%3D1&lang=en#sample%2B123%3D';
		const text = 'Help: https://help.example.test/guide\nSign in: <' + url.replace('&', '&amp;') + '>.';
		expect(extractTextActionLink(text, 'Your secure link')).toEqual({ kind: 'login', hostname: 'example.test', url });
	});
});
