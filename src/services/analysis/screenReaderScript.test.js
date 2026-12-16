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

async function readDocument(html, screenReader) {
  const page = await browser.newPage();

  try {
    await page.setContent(html);

    return await generateScreenReaderScript(page, screenReader);
  } finally {
    await page.close();
  }
}

// 문서 제목 줄을 뺀 본문 대본
async function readScript(body, screenReader = 'voiceover') {
  const script = await readDocument(
    `<!doctype html><html lang="ko"><body>${body}</body></html>`,
    screenReader
  );

  return script.slice(1);
}

const texts = (script) => script.map((line) => line.text);

describe('generateScreenReaderScript', () => {
  it('페이지를 열면 문서 제목부터 읽는다', async () => {
    const html =
      '<!doctype html><html><head><title>스튜디오</title></head><body>본문</body></html>';

    assert.deepEqual(await readDocument(html, 'voiceover'), [
      { text: 'HTML 콘텐츠, 스튜디오', selector: '' },
      { text: '본문', selector: 'html > body' },
    ]);
    assert.deepEqual(texts(await readDocument(html, 'nvda')), ['스튜디오 문서', '본문']);
  });

  it('VoiceOver는 문단 글을 읽고, 같은 블록의 인라인 글은 합치며 링크에서 나눈다', async () => {
    const script = await readScript(
      '<p>이 문단은 <strong>꼭</strong> <a href="/x">자세히 보기</a>를 포함합니다.</p>'
    );

    assert.deepEqual(script, [
      { text: '이 문단은 꼭', selector: 'html > body > p' },
      { text: '링크, 자세히 보기', selector: 'html > body > p > a', targets: [{ focusOrder: 1 }] },
      { text: '를 포함합니다.', selector: 'html > body > p' },
    ]);
  });

  it('NVDA는 같은 줄의 글과 인라인 링크를 한 줄로 읽고, Tab으로는 링크로 바로 옮겨 간다', async () => {
    const script = await readScript(
      '<p>이 문단은 <a href="/x">자세히 보기</a>를 포함합니다.</p><p>다음 문단</p>',
      'nvda'
    );

    assert.deepEqual(script, [
      {
        text: '이 문단은 링크 자세히 보기 를 포함합니다.',
        selector: 'html > body > p',
        targets: [{ text: '자세히 보기 링크', selector: 'html > body > p > a', focusOrder: 1 }],
      },
      { text: '다음 문단', selector: 'html > body > p:nth-of-type(2)' },
    ]);
  });

  it('줄바꿈과 서로 다른 블록은 다른 줄로 읽는다', async () => {
    const script = await readScript('<div>첫째<br>둘째</div><div>셋째</div>');

    assert.deepEqual(texts(script), ['첫째', '둘째', '셋째']);
  });

  it('합친 줄은 그 글을 감싼 가장 가까운 요소를 가리키고, id가 있는 요소부터 selector를 줄인다', async () => {
    const script = await readScript(`
      <p><span><strong id="first">하나</strong> <em id="second">둘</em></span></p>
      <main id="content"><p><span><b>셋</b> <i>넷</i></span></p></main>`);

    assert.deepEqual(script, [
      { text: '하나 둘', selector: 'html > body > p > span' },
      { text: '메인', selector: 'main#content', targets: [{ landmark: true }] },
      { text: '셋 넷', selector: 'main#content > p > span' },
      { text: '메인의 끝', selector: 'main#content' },
    ]);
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

    assert.deepEqual(
      script.map(({ text, selector }) => ({ text, selector })),
      [
        { text: '링크, 스튜디오 홈', selector: 'html > body > a' },
        { text: '이메일', selector: 'html > body > label' },
        { text: '텍스트 필드, 이메일, 필수 사항', selector: 'input#email' },
        {
          text: '체크상자, 약관 동의, 선택 해제됨',
          selector: 'html > body > label:nth-of-type(2) > input',
        },
        { text: '임시 저장', selector: 'span#save-label' },
        { text: '버튼, 임시 저장', selector: 'html > body > button' },
        { text: '보안 텍스트 필드, 비밀번호', selector: 'html > body > input:nth-of-type(2)' },
      ]
    );
  });

  describe('역할과 상태', () => {
    const body = `
      <div role="heading" aria-level="2">ARIA 제목</div>
      <h3><a href="/post">글 제목</a></h3>
      <div><button aria-expanded="false" aria-haspopup="true" aria-describedby="menu-help">메뉴</button></div>
      <p id="menu-help">사이드 메뉴를 엽니다</p>
      <div><div role="button" tabindex="0" aria-pressed="true">굵게</div></div>
      <div><button disabled>저장</button></div>
      <div><a href="/blog" aria-current="page">블로그</a></div>
      <div><input type="checkbox" aria-label="동의"></div>
      <div><select aria-label="언어"><option>한국어</option></select></div>`;

    it('VoiceOver는 macOS VoiceOver 문구로 읽는다', async () => {
      assert.deepEqual(texts(await readScript(body)), [
        '머리말 단계 2, ARIA 제목',
        '머리말 단계 3, 링크, 글 제목',
        '버튼, 메뉴, 축소됨, 팝업 있음, 사이드 메뉴를 엽니다',
        '사이드 메뉴를 엽니다',
        '토글 버튼, 굵게, 켬',
        '버튼, 저장, 비활성화됨',
        '링크, 블로그, 현재 페이지',
        '체크상자, 동의, 선택 해제됨',
        '팝업 버튼, 언어, 한국어, 축소됨',
      ]);
    });

    it('NVDA는 NVDA 문구와 순서로 읽고, 설명은 Tab으로 옮겨 갔을 때만 읽는다', async () => {
      const script = await readScript(body, 'nvda');

      assert.deepEqual(texts(script), [
        '제목 수준 2 ARIA 제목',
        '제목 수준 3 링크 글 제목',
        '버튼 축소됨 하위 메뉴 메뉴',
        '사이드 메뉴를 엽니다',
        '전환 버튼 눌림 굵게',
        '버튼 사용불가 저장',
        '링크 현재 페이지 블로그',
        '동의 체크상자 체크 안 함',
        '언어 콤보상자 축소됨 한국어',
      ]);
      assert.equal(script[2].targets[0].text, '메뉴 버튼 축소됨 하위 메뉴 사이드 메뉴를 엽니다');
    });

    it('날짜 · 시간 · 색상 입력과 팝업 종류도 스크린 리더 문구로 읽는다', async () => {
      const fields = `
        <div><input type="date" aria-label="시작일" value="2026-12-16"></div>
        <div><input type="datetime-local" aria-label="회의"></div>
        <div><input type="time" aria-label="시각" value="09:30"></div>
        <div><input type="color" aria-label="색" value="#ff0000"></div>
        <div><button aria-haspopup="grid">날짜 고르기</button></div>
        <div><button aria-haspopup="tree">폴더 고르기</button></div>`;

      assert.deepEqual(texts(await readScript(fields)), [
        '날짜 필드, 시작일, 2026-12-16',
        '날짜 및 시간 필드, 회의',
        '시간 필드, 시각, 09:30',
        '색상 저장소, 색, #ff0000',
        '버튼, 날짜 고르기, 팝업 있음',
        '버튼, 폴더 고르기, 팝업 있음',
      ]);
      assert.deepEqual(texts(await readScript(fields, 'nvda')), [
        '시작일 날짜 입력란 2026-12-16',
        '회의 날짜 입력란',
        '시각 날짜 입력란 09:30',
        '색 색상 선택기 #ff0000',
        '버튼 그리드 열기 날짜 고르기',
        '버튼 트리 열기 폴더 고르기',
      ]);
    });
  });

  it('영역 · 목록 · 표에 들어갈 때와 나올 때 알리고, 안의 글을 영역 줄에 겹쳐 읽지 않는다', async () => {
    const body = `
      <header><nav aria-label="주 메뉴"><ul><li><a href="/a">소개</a></li><li><a href="/b">블로그</a></li></ul></nav></header>
      <main><ol><li>하나</li></ol>
        <table><caption>성적</caption><tr><th>이름</th><th>점수</th></tr><tr><td>철수</td><td>90</td></tr></table>
      </main>
      <section>이름 없는 섹션</section>`;

    assert.deepEqual(texts(await readScript(body)), [
      '배너',
      '탐색, 주 메뉴',
      '목록, 2 항목',
      '링크, 소개',
      '링크, 블로그',
      '목록의 끝',
      '탐색의 끝',
      '배너의 끝',
      '메인',
      '목록, 1 항목',
      '1. 하나',
      '목록의 끝',
      '표, 성적, 2행, 2열',
      '이름',
      '점수',
      '철수',
      '90',
      '표의 끝',
      '메인의 끝',
      '이름 없는 섹션',
    ]);
    assert.deepEqual(texts(await readScript(body, 'nvda')).slice(0, 13), [
      '배너 랜드마크',
      '주 메뉴 탐색 랜드마크',
      '목록 항목 수 2개',
      '링크 소개',
      '링크 블로그',
      '목록 끝',
      '탐색 랜드마크 끝',
      '배너 랜드마크 끝',
      '주요 내용 랜드마크',
      '목록 항목 수 1개',
      '1. 하나',
      '목록 끝',
      '성적 표 행 2개, 열 2개',
    ]);
  });

  it('표의 열 수는 colspan · rowspan으로 합친 칸까지 센다', async () => {
    const script = await readScript(`
      <table>
        <tr><th rowspan="2">분기</th><th colspan="2">매출</th></tr>
        <tr><th>국내</th><th>해외</th></tr>
        <tr><td colspan="2">합계</td><td>30</td></tr>
      </table>`);

    assert.equal(script[0].text, '표, 3행, 3열');
  });

  it('줄마다 Tab 순서와 제목 · 랜드마크로 바로 옮겨 갈 대상을 붙인다', async () => {
    const script = await readScript(
      `<nav aria-label="주 메뉴"><a href="/a">소개</a></nav>
      <h2><a href="/post">글 제목</a></h2>
      <div><button tabindex="1">먼저</button></div>
      <div><button disabled>사용 불가</button></div>
      <div><button tabindex="-1">Tab 제외</button></div>`,
      'nvda'
    );

    assert.deepEqual(
      script.filter((line) => line.targets),
      [
        {
          text: '주 메뉴 탐색 랜드마크',
          selector: 'html > body > nav',
          targets: [{ landmark: true }],
        },
        {
          text: '링크 소개',
          selector: 'html > body > nav > a',
          targets: [{ text: '소개 링크', focusOrder: 2 }],
        },
        {
          text: '제목 수준 2 링크 글 제목',
          selector: 'html > body > h2',
          targets: [
            { text: '글 제목 제목 수준 2', headingLevel: 2 },
            { text: '글 제목 링크', selector: 'html > body > h2 > a', focusOrder: 3 },
          ],
        },
        {
          text: '버튼 먼저',
          selector: 'html > body > div > button',
          targets: [{ text: '먼저 버튼', focusOrder: 1 }],
        },
      ]
    );
  });

  it('tabindex가 같으면 Tab은 문서 순서로 옮겨 가고, 라디오 그룹에는 한 번만 들어간다', async () => {
    const script = await readScript(`
      <div role="list" aria-owns="moved"><div role="listitem"><button>첫째</button></div></div>
      <button>둘째</button>
      <div role="listitem" id="moved"><button>셋째</button></div>
      <form>
        <input type="radio" name="size" aria-label="작게">
        <input type="radio" name="size" aria-label="크게">
        <input type="radio" name="color" aria-label="빨강">
        <input type="radio" name="color" aria-label="파랑" checked>
      </form>
      <input type="radio" name="size" aria-label="폼 밖">`);
    const focusOrder = script
      .filter((line) => line.targets?.some((target) => target.focusOrder))
      .map((line) => [line.text, line.targets[0].focusOrder]);

    // aria-owns로 읽는 순서가 바뀐 셋째 버튼도 Tab으로는 문서 순서대로 옮겨 간다.
    assert.deepEqual(focusOrder, [
      ['버튼, 첫째', 1],
      ['버튼, 셋째', 3],
      ['버튼, 둘째', 2],
      ['라디오 버튼, 작게, 선택 해제됨', 4],
      ['라디오 버튼, 파랑, 선택됨', 5],
      ['라디오 버튼, 폼 밖, 선택 해제됨', 6],
    ]);
  });

  it('제목 안 입력란과 따로 읽는 줄이 없는 포커스 요소도 Tab으로 옮겨 갈 대상에 넣는다', async () => {
    const script = await readScript(`
      <h2>검색 <input aria-label="검색어"></h2>
      <div tabindex="0"><p>카드 내용</p></div>
      <p>문단 안 <span tabindex="0">인라인 대상</span></p>
      <div tabindex="0" aria-label="빈 영역"></div>`);

    assert.deepEqual(
      script.map((line) => line.targets),
      [
        [
          { headingLevel: 2 },
          { text: '텍스트 필드, 검색어', selector: 'html > body > h2 > input', focusOrder: 1 },
        ],
        [{ selector: 'html > body > div', focusOrder: 2 }],
        [
          { selector: 'html > body > p > span', focusOrder: 3 },
          // 문서 끝에서 다음 줄이 없으면 마지막 줄에 붙인다.
          { text: '빈 영역', selector: 'html > body > div:nth-of-type(2)', focusOrder: 4 },
        ],
      ]
    );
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

  it('CSS로 넣은 글은 감싼 요소의 글과 함께 읽는다', async () => {
    const script = await readScript(
      '<style>.star::before { content: "★ "; }</style><p class="star">별표 문단</p>'
    );

    assert.deepEqual(script, [{ text: '★ 별표 문단', selector: 'html > body > p' }]);
  });
});
