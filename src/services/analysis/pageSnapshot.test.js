import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import puppeteer from 'puppeteer';

import { createBrowserLaunchOptions } from './index.js';
import { capturePageSnapshot, waitForPageToSettle } from './pageSnapshot.js';

const PAGE_URL = 'https://example.com/app/page.html';

let browser;

before(async () => {
  browser = await puppeteer.launch(createBrowserLaunchOptions());
});

after(async () => {
  await browser?.close();
});

// 실제 Chromium에서 PAGE_URL 주소의 문서로 연다. 다른 요청은 모두 막아 네트워크를 쓰지 않는다.
async function openPage(html) {
  const page = await browser.newPage();

  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (request.url() === PAGE_URL) {
      void request.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      return;
    }

    void request.abort();
  });
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' });

  return page;
}

describe('capturePageSnapshot', () => {
  it('리소스 주소를 절대 경로로 바꾸고 링크와 문서 안 참조는 그대로 둔다', async () => {
    const page = await openPage(`<!doctype html>
      <html><head>
        <link rel="stylesheet" href="/static/site.css" crossorigin integrity="sha384-test">
        <style>@import "theme.css"; .hero { background: url(images/hero.png); }</style>
      </head><body>
        <img id="photo" src="photo.png" srcset="photo-1x.png 1x, //cdn.example.net/photo-2x.png 2x">
        <img id="inline" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <div style="background-image: url('../banner.png')"></div>
        <a href="/next">다음</a>
        <svg><defs><linearGradient id="g"></linearGradient></defs>
          <rect fill="url(#g)"></rect><image href="icon.svg"></image></svg>
      </body></html>`);

    try {
      const snapshot = await capturePageSnapshot(page);

      assert.match(snapshot, /^<!DOCTYPE html>/);
      assert.ok(snapshot.includes('href="https://example.com/static/site.css"'));
      assert.doesNotMatch(snapshot, /crossorigin|integrity/);
      assert.ok(snapshot.includes('@import "https://example.com/app/theme.css"'));
      assert.ok(snapshot.includes('url("https://example.com/app/images/hero.png")'));
      assert.ok(snapshot.includes('src="https://example.com/app/photo.png"'));
      assert.ok(
        snapshot.includes(
          'srcset="https://example.com/app/photo-1x.png 1x, https://cdn.example.net/photo-2x.png 2x"'
        )
      );
      assert.ok(snapshot.includes('src="data:image/gif;base64,R0lGODlhAQABAAAAACw="'));
      assert.ok(snapshot.includes('url(&quot;https://example.com/banner.png&quot;)'));
      assert.ok(snapshot.includes('href="/next"'));
      assert.ok(snapshot.includes('fill="url(#g)"'));
      assert.ok(snapshot.includes('href="https://example.com/app/icon.svg"'));
      // 실제 문서는 그대로 두고 복제본만 고친다.
      assert.equal(await page.$eval('#photo', (image) => image.getAttribute('src')), 'photo.png');
    } finally {
      await page.close();
    }
  });

  it('CSSOM에만 있는 규칙과 adoptedStyleSheets를 style 텍스트로 옮긴다', async () => {
    const page = await openPage(`<!doctype html>
      <html><head><style id="dynamic"></style></head><body>
        <script>
          document.getElementById('dynamic').sheet.insertRule('.dynamic { color: rgb(255, 0, 0); }');
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('.adopted { color: blue; }');
          document.adoptedStyleSheets = [sheet];
        </script>
      </body></html>`);

    try {
      const snapshot = await capturePageSnapshot(page);

      assert.ok(snapshot.includes('.dynamic { color: rgb(255, 0, 0); }'));
      assert.ok(snapshot.includes('data-screen-reader-studio-adopted'));
      assert.ok(snapshot.includes('.adopted { color: blue; }'));
    } finally {
      await page.close();
    }
  });

  it('규칙 수가 같아도 CSSOM으로 바뀐 규칙 내용을 반영한다', async () => {
    const page = await openPage(`<!doctype html>
      <html><head><style id="toggled">.panel { display: none; }</style></head><body>
        <script>
          document.getElementById('toggled').sheet.cssRules[0].style.display = 'block';
        </script>
      </body></html>`);

    try {
      const snapshot = await capturePageSnapshot(page);

      assert.ok(snapshot.includes('.panel { display: block; }'));
      assert.ok(!snapshot.includes('display: none'));
    } finally {
      await page.close();
    }
  });

  it('url(이 아주 많이 반복된 CSS도 오래 걸리지 않고 직렬화한다', async () => {
    const page = await openPage(
      `<!doctype html><html><head><style>/*${'url('.repeat(32_000)}*/</style></head></html>`
    );

    try {
      const startedAt = Date.now();

      await capturePageSnapshot(page);

      assert.ok(Date.now() - startedAt < 1_000, `${Date.now() - startedAt}ms 걸렸습니다.`);
    } finally {
      await page.close();
    }
  });
});

describe('waitForPageToSettle', () => {
  it('스크립트가 늦게 그리는 내용과 스크롤해야 나타나는 내용을 기다린다', async () => {
    const page = await openPage(`<!doctype html>
      <html><body>
        <div id="list"></div>
        <div style="height: 3000px"></div>
        <div id="sentinel"></div>
        <script>
          let count = 0;
          const timer = setInterval(() => {
            count += 1;
            const item = document.createElement('p');
            item.textContent = '항목 ' + count;
            document.getElementById('list').append(item);
            if (count === 6) clearInterval(timer);
          }, 200);
          new IntersectionObserver((entries, observer) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              const footer = document.createElement('footer');
              footer.id = 'lazy';
              document.body.append(footer);
              observer.disconnect();
            }
          }).observe(document.getElementById('sentinel'));
        </script>
      </body></html>`);

    try {
      const result = await waitForPageToSettle(page, { timeoutMs: 10_000 });
      const snapshot = await capturePageSnapshot(page);

      assert.equal(result.scrolled, true);
      assert.equal(result.domQuiet, true);
      assert.ok(snapshot.includes('항목 6'));
      assert.ok(snapshot.includes('id="lazy"'));
      assert.equal(await page.evaluate(() => globalThis.scrollY), 0);
    } finally {
      await page.close();
    }
  });

  it('DOM이 계속 바뀌어도 정해진 시간 안에 끝내고, 시간이 모자라면 스크롤하지 않는다', async () => {
    const page = await openPage(`<!doctype html>
      <html><body><p id="clock"></p>
        <script>
          setInterval(() => {
            document.getElementById('clock').textContent = String(Date.now());
          }, 50);
        </script>
      </body></html>`);

    try {
      const result = await waitForPageToSettle(page, { timeoutMs: 2_000 });

      assert.equal(result.domQuiet, false);
      assert.equal(result.scrolled, false);
      assert.ok(result.elapsedMs < 4_000, `${result.elapsedMs}ms 걸렸습니다.`);
    } finally {
      await page.close();
    }
  });
});
