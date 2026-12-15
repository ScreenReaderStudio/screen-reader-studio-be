import { NETWORK_IDLE_TIMEOUT_MS, PAGE_SETTLE_TIMEOUT_MS } from './config.js';
import { AnalysisCancelledError } from './errors.js';

const NETWORK_IDLE_TIME_MS = 500;
const DOM_QUIET_TIME_MS = 1_000;
const SCROLL_STEP_DELAY_MS = 150;
const MAX_SCROLL_STEPS = 10;
// 스크롤 뒤 고정 헤더 같은 상태가 원래대로 돌아올 시간이 없으면 스크롤하지 않는다.
const MIN_TIME_FOR_SCROLL_MS = 5_000;

function throwIfAborted(signal) {
  if (!signal?.aborted) {
    return;
  }

  if (signal.reason instanceof Error) {
    throw signal.reason;
  }

  throw new AnalysisCancelledError();
}

// 기다리다 시간이 다 됐거나, 페이지가 스스로 다른 주소로 이동해 실행 문맥이 바뀐 경우에는
// 분석을 멈추지 않고 다음 단계로 넘어간다.
function isSoftWaitError(error) {
  return (
    error?.name === 'TimeoutError' ||
    /Execution context was destroyed|Cannot find context/i.test(error?.message ?? '')
  );
}

// 아래 두 함수는 page.evaluate로 브라우저 안에서 실행된다. 바깥 변수를 참조하지 않는다.
async function scrollThroughPage({ maxSteps, stepDelayMs, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  const scroller = document.scrollingElement ?? document.documentElement;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  for (let step = 0; step < maxSteps && Date.now() < deadline; step += 1) {
    const previousTop = scroller.scrollTop;

    window.scrollTo({ top: previousTop + window.innerHeight, behavior: 'instant' });
    await sleep(stepDelayMs);

    if (scroller.scrollTop === previousTop) {
      break;
    }
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
  // 맨 위로 돌아온 뒤 스크롤 이벤트 처리기가 고정 헤더 같은 상태를 되돌릴 시간을 준다.
  await sleep(stepDelayMs * 2);
}

function waitForDomQuiet({ quietMs, timeoutMs }) {
  return new Promise((resolve) => {
    let quietTimer;
    let timeoutTimer;
    const observer = new MutationObserver(() => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => finish(true), quietMs);
    });
    const finish = (isQuiet) => {
      observer.disconnect();
      clearTimeout(quietTimer);
      clearTimeout(timeoutTimer);
      resolve(isQuiet);
    };

    observer.observe(document, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    quietTimer = setTimeout(() => finish(true), quietMs);
    timeoutTimer = setTimeout(() => finish(false), timeoutMs);
  });
}

/**
 * 스크립트로 화면을 그리는 페이지가 내용을 다 채울 때까지 기다린다.
 * load 이벤트, 네트워크 유휴, 지연 로딩을 깨우는 스크롤, DOM 변화 멈춤을 차례로 기다리며
 * 전체 시간은 timeoutMs를 넘지 않는다. 시간이 다 되면 그 시점의 화면으로 진행한다.
 */
export async function waitForPageToSettle(
  page,
  {
    signal,
    timeoutMs = PAGE_SETTLE_TIMEOUT_MS,
    networkIdleTimeoutMs = NETWORK_IDLE_TIMEOUT_MS,
  } = {}
) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;

  const runStep = async (operation, maxTimeoutMs = Number.POSITIVE_INFINITY) => {
    const timeout = Math.min(deadline - Date.now(), maxTimeoutMs);

    // Puppeteer는 timeout 0을 '제한 없음'으로 해석하므로 남은 시간이 없으면 건너뛴다.
    if (timeout <= 0) {
      return false;
    }

    try {
      return (await operation(timeout)) !== false;
    } catch (error) {
      throwIfAborted(signal);

      if (isSoftWaitError(error)) {
        return false;
      }

      throw error;
    }
  };
  const waitForNetworkIdle = () =>
    runStep(
      (timeout) => page.waitForNetworkIdle({ idleTime: NETWORK_IDLE_TIME_MS, timeout, signal }),
      networkIdleTimeoutMs
    );

  const loaded = await runStep((timeout) =>
    page.waitForFunction(() => document.readyState === 'complete', {
      polling: 100,
      timeout,
      signal,
    })
  );
  const networkIdle = await waitForNetworkIdle();
  const scrolled =
    deadline - Date.now() >= MIN_TIME_FOR_SCROLL_MS &&
    (await runStep((timeout) =>
      page.evaluate(scrollThroughPage, {
        maxSteps: MAX_SCROLL_STEPS,
        stepDelayMs: SCROLL_STEP_DELAY_MS,
        timeoutMs: timeout,
      })
    ));
  // 스크롤하지 않았다면 새로 불러올 것도 없으므로 기다리지 않는다(null은 건너뛴 단계).
  const networkIdleAfterScroll = scrolled ? await waitForNetworkIdle() : null;
  const domQuiet = await runStep((timeout) =>
    page.evaluate(waitForDomQuiet, { quietMs: DOM_QUIET_TIME_MS, timeoutMs: timeout })
  );

  return {
    domQuiet,
    elapsedMs: Date.now() - startedAt,
    loaded,
    networkIdle,
    networkIdleAfterScroll,
    scrolled,
  };
}

/**
 * page.evaluate로 브라우저 안에서 실행해, 미리보기 iframe에서도 같은 모양이 나오도록 문서를 직렬화한다.
 * - 미리보기는 blob URL로 열려 상대 경로가 풀리지 않으므로 리소스 주소를 절대 경로로 바꾼다.
 * - CSS-in-JS가 CSSOM에만 넣은 규칙은 HTML에 남지 않으므로 <style> 텍스트로 옮긴다.
 * 실제 문서는 바꾸지 않고, 리소스를 불러오지 않는 별도 문서에 복제해서 고친다.
 */
function serializeDocumentForPreview() {
  const baseUrl = document.baseURI;
  const schemePattern = /^[a-z][a-z\d+.-]*:/i;

  const resolveUrl = (value) => {
    const trimmedValue = value.trim();

    if (
      trimmedValue.length === 0 ||
      trimmedValue.startsWith('#') ||
      trimmedValue.includes('\\') ||
      schemePattern.test(trimmedValue)
    ) {
      return value;
    }

    try {
      return new URL(trimmedValue, baseUrl).href;
    } catch {
      return value;
    }
  };

  // 따옴표 없는 url() 값에는 '('가 올 수 없다. '('를 제외해야 'url(url(...'처럼 반복된 입력에서
  // 정규식이 남은 문자열을 거듭 훑지 않는다(입력 길이에 비례하는 시간으로 끝난다).
  const resolveCssUrls = (cssText) =>
    cssText
      .replace(
        /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^()"'\s]+))\s*\)/gi,
        (match, doubleQuoted, singleQuoted, unquoted) => {
          const value = doubleQuoted ?? singleQuoted ?? unquoted;
          const resolvedValue = resolveUrl(value);

          return resolvedValue === value ? match : `url("${resolvedValue}")`;
        }
      )
      .replace(/@import\s+(["'])([^"']*)\1/gi, (match, quote, value) => {
        const resolvedValue = resolveUrl(value);

        return resolvedValue === value ? match : `@import "${resolvedValue}"`;
      });

  // srcset 후보는 '주소 설명자' 쌍을 쉼표로 구분한다. 주소 안의 쉼표는 공백 전까지 주소로 본다.
  const resolveSrcset = (srcset) => {
    const candidates = [];
    let index = 0;

    while (index < srcset.length) {
      while (index < srcset.length && /[\s,]/.test(srcset[index])) {
        index += 1;
      }

      if (index >= srcset.length) {
        break;
      }

      let start = index;

      while (index < srcset.length && !/\s/.test(srcset[index])) {
        index += 1;
      }

      let url = srcset.slice(start, index);
      let descriptor = '';

      if (url.endsWith(',')) {
        url = url.replace(/,+$/, '');
      } else {
        start = index;

        while (index < srcset.length && srcset[index] !== ',') {
          index += 1;
        }

        descriptor = srcset.slice(start, index).trim();
      }

      const resolvedUrl = resolveUrl(url);

      candidates.push(descriptor ? `${resolvedUrl} ${descriptor}` : resolvedUrl);
    }

    return candidates.join(', ');
  };

  const readRules = (sheet) => {
    try {
      return sheet?.cssRules ?? null;
    } catch {
      return null;
    }
  };

  const serializeRules = (rules) => Array.from(rules, (rule) => rule.cssText).join('\n');

  const isChangedThroughCssom = (styleElement, rules) => {
    const text = styleElement.textContent ?? '';

    if (text.trim().length === 0) {
      return rules.length > 0;
    }

    try {
      const parsedSheet = new CSSStyleSheet();
      // 같은 엔진으로 원문을 다시 파싱해 규칙 내용을 비교한다. 규칙 수가 같아도 insertRule·
      // rule.style 변경처럼 CSSOM으로 바뀐 내용을 찾아낸다. replaceSync는 @import를 무시하므로
      // 실제 시트에서도 @import를 빼고 비교한다.
      const liveRules = Array.from(rules).filter((rule) => !(rule instanceof CSSImportRule));

      parsedSheet.replaceSync(text);

      return serializeRules(parsedSheet.cssRules) !== serializeRules(liveRules);
    } catch {
      return false;
    }
  };

  const inertDocument = document.implementation.createHTMLDocument('');
  const root = inertDocument.importNode(document.documentElement, true);

  const liveStyleElements = document.querySelectorAll('style');
  const snapshotStyleElements = root.querySelectorAll('style');

  if (liveStyleElements.length === snapshotStyleElements.length) {
    liveStyleElements.forEach((styleElement, index) => {
      const rules = readRules(styleElement.sheet);

      if (rules && isChangedThroughCssom(styleElement, rules)) {
        snapshotStyleElements[index].textContent = serializeRules(rules);
      }
    });
  }

  const adoptedCss = (document.adoptedStyleSheets ?? [])
    .map((sheet) => readRules(sheet))
    .filter(Boolean)
    .map(serializeRules)
    .join('\n');
  const head = root.querySelector('head');

  if (adoptedCss && head) {
    const adoptedStyleElement = inertDocument.createElement('style');

    adoptedStyleElement.setAttribute('data-screen-reader-studio-adopted', '');
    adoptedStyleElement.textContent = adoptedCss;
    head.append(adoptedStyleElement);
  }

  // 링크(a, area)와 폼 주소는 바꾸지 않는다. 미리보기에서 눌러 실제 사이트로 이동하지 않게 둔다.
  root.querySelectorAll('*').forEach((element) => {
    const tagName = element.localName;

    // 미리보기 iframe은 origin이 null이라 CORS 요청이 대부분 거부된다. crossorigin을 지워 일반 요청으로
    // 받고, CORS 없이 받은 리소스는 무결성 검사를 할 수 없으므로 integrity도 함께 지운다.
    element.removeAttribute('crossorigin');
    element.removeAttribute('integrity');

    ['src', 'poster', 'background'].forEach((attributeName) => {
      if (element.hasAttribute(attributeName)) {
        element.setAttribute(attributeName, resolveUrl(element.getAttribute(attributeName)));
      }
    });

    if (tagName === 'link' && element.hasAttribute('href')) {
      element.setAttribute('href', resolveUrl(element.getAttribute('href')));
    }

    if (tagName === 'image' || tagName === 'feImage') {
      ['href', 'xlink:href'].forEach((attributeName) => {
        if (element.hasAttribute(attributeName)) {
          element.setAttribute(attributeName, resolveUrl(element.getAttribute(attributeName)));
        }
      });
    }

    ['srcset', 'imagesrcset'].forEach((attributeName) => {
      if (element.hasAttribute(attributeName)) {
        element.setAttribute(attributeName, resolveSrcset(element.getAttribute(attributeName)));
      }
    });

    const inlineStyle = element.getAttribute('style');

    if (inlineStyle?.includes('url(')) {
      element.setAttribute('style', resolveCssUrls(inlineStyle));
    }

    if (tagName === 'style' && /url\(|@import/i.test(element.textContent ?? '')) {
      element.textContent = resolveCssUrls(element.textContent);
    }
  });

  const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) : '';

  return `${doctype}${root.outerHTML}`;
}

export function capturePageSnapshot(page) {
  return page.evaluate(serializeDocumentForPreview);
}
