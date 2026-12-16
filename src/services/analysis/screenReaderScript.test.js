import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import puppeteer from 'puppeteer';

import { createBrowserLaunchOptions } from './index.js';
import { generateScreenReaderScript } from './screenReaderScript.js';

let browser;

before(async () => {
  browser = await puppeteer.launch(createBrowserLaunchOptions());
});

after(async () => {
  await browser?.close();
});

async function readScript(body, screenReader = 'voiceover') {
  const page = await browser.newPage();

  try {
    await page.setContent(`<!doctype html><html lang="ko"><body>${body}</body></html>`);

    return await generateScreenReaderScript(page, screenReader);
  } finally {
    await page.close();
  }
}

const texts = (script) => script.map((line) => line.text);

describe('generateScreenReaderScript', () => {
  it('문단 글을 읽고, 같은 블록의 인라인 글은 한 줄로 합치며 링크에서 나눈다', async () => {
    const script = await readScript(
      '<p>이 문단은 <strong>꼭</strong> <a href="/x">자세히 보기</a>를 포함합니다.</p>'
    );

    assert.deepEqual(script, [
      { text: '이 문단은 꼭', selector: 'html > body > p' },
      { text: '링크, 자세히 보기', selector: 'html > body > p > a' },
      { text: '를 포함합니다.', selector: 'html > body > p' },
    ]);
  });

  it('줄바꿈과 서로 다른 블록은 다른 줄로 읽는다', async () => {
    const script = await readScript('<div>첫째<br>둘째</div><div>셋째</div>');

    assert.deepEqual(texts(script), ['첫째', '둘째', '셋째']);
  });

  it('숨긴 내용과 장식 이미지는 읽지 않고, 화면에만 숨긴 글은 읽는다', async () => {
    const script = await readScript(`
      <style>.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }</style>
      <div aria-hidden="true">aria-hidden 글</div>
      <div style="display: none">display none 글</div>
      <div hidden>hidden 글</div>
      <img src="deco.png" alt="">
      <span class="sr-only">스크린 리더 전용 글</span>`);

    assert.deepEqual(texts(script), ['스크린 리더 전용 글']);
  });

  it('브라우저가 계산한 접근 가능한 이름을 읽는다', async () => {
    const script = await readScript(`
      <a href="/"><img src="logo.png" alt="스튜디오 홈"></a>
      <label for="email">이메일</label><input id="email" type="email" required>
      <label><input type="checkbox"> 약관 동의</label>
      <span id="save-label">임시 저장</span><button aria-labelledby="save-label">저장</button>
      <input type="password" aria-label="비밀번호" value="secret">`);

    assert.deepEqual(script, [
      { text: '링크, 스튜디오 홈', selector: 'html > body > a' },
      { text: '이메일', selector: 'html > body > label' },
      { text: '입력창, 이메일, 필수', selector: 'input#email' },
      {
        text: '체크박스, 약관 동의, 선택 안 됨',
        selector: 'html > body > label:nth-of-type(2) > input',
      },
      { text: '임시 저장', selector: 'span#save-label' },
      { text: '버튼, 임시 저장', selector: 'html > body > button' },
      { text: '보안 입력창, 비밀번호', selector: 'html > body > input:nth-of-type(2)' },
    ]);
  });

  it('ARIA 역할과 상태, 설명을 함께 읽는다', async () => {
    const script = await readScript(`
      <div role="heading" aria-level="2">ARIA 제목</div>
      <h3><a href="/post">글 제목</a></h3>
      <button aria-expanded="false" aria-describedby="menu-help">메뉴</button>
      <p id="menu-help">사이드 메뉴를 엽니다</p>
      <div role="button" tabindex="0" aria-pressed="true">굵게</div>
      <button disabled>저장</button>
      <a href="/blog" aria-current="page">블로그</a>`);

    assert.deepEqual(texts(script), [
      '제목 레벨 2, ARIA 제목',
      '제목 레벨 3, 링크, 글 제목',
      '버튼, 메뉴, 접힘, 사이드 메뉴를 엽니다',
      '사이드 메뉴를 엽니다',
      '버튼, 굵게, 눌림',
      '버튼, 저장, 사용 불가',
      '링크, 블로그, 현재 페이지',
    ]);
  });

  it('영역과 목록, 표에 들어갈 때 알리고 안의 글을 영역 줄에 겹쳐 읽지 않는다', async () => {
    const script = await readScript(`
      <header><nav aria-label="주 메뉴"><ul><li><a href="/a">소개</a></li><li><a href="/b">블로그</a></li></ul></nav></header>
      <main><ol><li>하나</li></ol>
        <table><caption>성적</caption><tr><th>이름</th><th>점수</th></tr><tr><td>철수</td><td>90</td></tr></table>
      </main>
      <section>이름 없는 섹션</section>`);

    assert.deepEqual(texts(script), [
      '배너',
      '네비게이션, 주 메뉴',
      '목록, 항목 2개',
      '링크, 소개',
      '링크, 블로그',
      '메인 콘텐츠',
      '목록, 항목 1개',
      '1. 하나',
      '표, 성적, 행 2개, 열 2개',
      '이름',
      '점수',
      '철수',
      '90',
      '이름 없는 섹션',
    ]);
  });

  it('position: fixed 요소도 읽는다', async () => {
    const script = await readScript(
      '<button style="position: fixed; bottom: 0; right: 0">문의하기</button>'
    );

    assert.deepEqual(texts(script), ['버튼, 문의하기']);
  });

  it('shadow DOM 안의 글을 읽고 위치는 바깥 호스트로 가리킨다', async () => {
    const script = await readScript(`
      <user-card></user-card>
      <script>
        customElements.define('user-card', class extends HTMLElement {
          connectedCallback() {
            this.attachShadow({ mode: 'open' }).innerHTML = '<p>카드 내용</p>';
          }
        });
      </script>`);

    assert.deepEqual(script, [{ text: '카드 내용', selector: 'html > body > user-card' }]);
  });

  it('NVDA는 이름을 먼저 읽는다', async () => {
    const script = await readScript(
      '<a href="/x">자세히 보기</a><input type="checkbox" aria-label="동의" checked>',
      'nvda'
    );

    assert.deepEqual(texts(script), ['자세히 보기, 링크', '동의, 체크박스, 선택됨']);
  });
});
