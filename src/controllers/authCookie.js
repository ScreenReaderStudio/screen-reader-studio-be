const ACCESS_TOKEN_COOKIE_NAME = 'accessToken';
const ACCESS_TOKEN_MAX_AGE_MS = 1000 * 60 * 60 * 24;

// 프론트엔드와 백엔드는 서로 다른 사이트라, 브라우저는 SameSite=None; Secure 쿠키만 저장하고 지운다.
// 삭제할 때도 저장할 때와 같은 속성을 써야 한다. SameSite=Strict로 지우면 브라우저가 그 응답의 쿠키를
// 거부해 로그아웃 뒤에도 쿠키가 남는다.
const ACCESS_TOKEN_COOKIE_OPTIONS = Object.freeze({
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  path: '/',
});

export function setAccessTokenCookie(res, token) {
  res.cookie(ACCESS_TOKEN_COOKIE_NAME, token, {
    ...ACCESS_TOKEN_COOKIE_OPTIONS,
    maxAge: ACCESS_TOKEN_MAX_AGE_MS,
  });
}

export function clearAccessTokenCookie(res) {
  res.clearCookie(ACCESS_TOKEN_COOKIE_NAME, ACCESS_TOKEN_COOKIE_OPTIONS);
}
