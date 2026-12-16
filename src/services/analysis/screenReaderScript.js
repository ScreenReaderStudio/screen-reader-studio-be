// 스크린 리더는 DOM을 직접 읽지 않고, 브라우저가 DOM으로 만든 접근성 트리를 읽는다.
// 그래서 대본도 Chrome이 계산한 접근성 트리를 원본으로 만든다. 역할 · 이름 · 상태 · 숨김 여부를
// 브라우저가 표준 규칙(HTML-AAM, accname)대로 계산하므로 여기서 다시 추측하지 않는다.
// 무엇을 어떤 말로 읽는지는 screenReaderSpeech.js가 스크린 리더별로 정한다.

import {
  mergesInlineControls,
  speakContainerEnd,
  speakContainerStart,
  speakControl,
  speakDocument,
} from './screenReaderSpeech.js';

const OBJECT_GROUP = 'screen-reader-script';
const DESCRIBE_CHUNK_SIZE = 500;

// 한 줄로 읽고 자식은 다시 읽지 않는 역할. 이름이 자식 글자로 계산되므로 자식까지 읽으면 같은 말이 두 번 나온다.
// 값은 screenReaderSpeech.js가 쓰는 역할 이름이다.
const CONTROL_ROLES = {
  link: 'link',
  button: 'button',
  DisclosureTriangle: 'disclosure',
  checkbox: 'checkbox',
  radio: 'radio',
  switch: 'switch',
  textbox: 'textbox',
  searchbox: 'searchbox',
  combobox: 'combobox',
  slider: 'slider',
  spinbutton: 'spinbutton',
  image: 'image',
  img: 'image',
  menuitem: 'menuitem',
  menuitemcheckbox: 'menuitemcheckbox',
  menuitemradio: 'menuitemradio',
  tab: 'tab',
  option: 'option',
  progressbar: 'progressbar',
  meter: 'meter',
  separator: 'separator',
  Iframe: 'frame',
  heading: 'heading',
};

// 들어갈 때와 나올 때 알리는 영역과 구조. 안의 내용은 그 사이에 한 줄씩 읽는다.
const CONTAINER_ROLES = {
  banner: 'banner',
  navigation: 'navigation',
  main: 'main',
  contentinfo: 'contentinfo',
  complementary: 'complementary',
  search: 'search',
  form: 'form',
  region: 'region',
  group: 'group',
  radiogroup: 'radiogroup',
  list: 'list',
  listbox: 'listbox',
  table: 'table',
  grid: 'table',
  treegrid: 'table',
  tree: 'tree',
  dialog: 'dialog',
  alertdialog: 'alertdialog',
  article: 'article',
  figure: 'figure',
  blockquote: 'blockquote',
  tablist: 'tablist',
  toolbar: 'toolbar',
  menu: 'menu',
  menubar: 'menubar',
};

const LANDMARK_ROLES = new Set([
  'banner',
  'navigation',
  'main',
  'contentinfo',
  'complementary',
  'search',
  'form',
  'region',
]);

// 이름이 있을 때만 알리는 역할. 이름 없는 form은 랜드마크가 아니고, 이름 없는 section은 Chrome이 region으로 만들지 않는다.
const NAMED_ONLY_ROLES = new Set(['form', 'region', 'group', 'radiogroup']);

// 읽지 않는 노드. InlineTextBox는 StaticText를 줄 단위로 나눈 조각이고, caption은 이미 표 이름으로 읽는다.
const SKIPPED_ROLES = new Set(['InlineTextBox', 'caption', 'MenuListPopup']);

const VALUE_ROLES = new Set([
  'textbox',
  'textarea',
  'searchbox',
  'password',
  'combobox',
  'select',
  'slider',
  'spinbutton',
  'progressbar',
  'meter',
]);
const TABLE_ROLES = new Set(['table', 'grid', 'treegrid']);
const CELL_ROLES = new Set(['cell', 'gridcell', 'columnheader', 'rowheader']);
const HEADING_FOCUS_ROLES = new Set(['link', 'button']);

function clean(value) {
  if (value === undefined || value === null) {
    return '';
  }

  return String(value).replace(/\s+/g, ' ').trim();
}

function readProperties(node) {
  return Object.fromEntries((node.properties ?? []).map(({ name, value }) => [name, value?.value]));
}

// node 아래에서 targetRoles 역할인 노드를 찾는다. stopRoles 역할(중첩된 목록 · 표 등) 안으로는 들어가지 않는다.
function findDescendants(node, byId, targetRoles, stopRoles = new Set()) {
  const found = [];
  const stack = [...(node.childIds ?? [])].reverse();

  while (stack.length > 0) {
    const child = byId.get(stack.pop());

    if (!child) {
      continue;
    }

    const role = child.role?.value;

    if (!child.ignored && targetRoles.has(role)) {
      found.push(child);
      continue;
    }
    if (!child.ignored && stopRoles.has(role)) {
      continue;
    }

    stack.push(...[...(child.childIds ?? [])].reverse());
  }

  return found;
}

function measureContainer(node, role, byId) {
  if (role === 'list') {
    return { items: findDescendants(node, byId, new Set(['listitem']), new Set(['list'])).length };
  }
  if (role === 'listbox') {
    return { items: findDescendants(node, byId, new Set(['option']), new Set(['listbox'])).length };
  }
  if (TABLE_ROLES.has(role)) {
    const rows = findDescendants(node, byId, new Set(['row']), TABLE_ROLES);
    const columns = Math.max(
      0,
      ...rows.map((row) => findDescendants(row, byId, CELL_ROLES).length)
    );

    return { rows: rows.length, columns };
  }

  return null;
}

// 글이나 요소의 DOM 위치를 찾을 후보. CSS ::before 글자처럼 DOM 노드가 없으면 가까운 조상으로 찾는다.
function getDomCandidates(node, byId) {
  const candidates = [];
  let current = node;

  while (current && candidates.length < 3) {
    if (current.backendDOMNodeId !== undefined) {
      candidates.push(current.backendDOMNodeId);
    }
    current = byId.get(current.parentId);
  }

  return candidates;
}

// 접근성 트리를 스크린 리더가 훑는 순서(깊이 우선)로 펼친다.
function linearizeTree(nodes) {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const root = nodes.find((node) => !byId.has(node.parentId));
  const items = [];
  const stack = root ? [{ node: root }] : [];
  const push = (item) => {
    const entry = { ...item, domCandidates: getDomCandidates(item.node, byId) };

    items.push(entry);

    return entry;
  };

  if (root) {
    items.push({ type: 'document', node: root, domCandidates: [] });
  }

  while (stack.length > 0) {
    const { node, end } = stack.pop();

    // 영역 안의 내용을 다 읽은 뒤 나오는 줄
    if (end) {
      items.push(end);
      continue;
    }

    const role = node.role?.value;
    const pushChildren = () => {
      for (let index = (node.childIds?.length ?? 0) - 1; index >= 0; index -= 1) {
        const child = byId.get(node.childIds[index]);

        if (child) {
          stack.push({ node: child });
        }
      }
    };

    // aria-hidden · display: none 등으로 숨긴 노드는 Chrome이 ignored로 표시한다.
    // 숨긴 노드의 자손도 ignored라서 따로 읽히지 않고, div 같은 의미 없는 묶음의 자손만 이어서 읽힌다.
    if (node.ignored) {
      pushChildren();
      continue;
    }
    if (SKIPPED_ROLES.has(role)) {
      continue;
    }
    if (role === 'LineBreak') {
      items.push({ type: 'break' });
      continue;
    }
    if (role === 'StaticText' || role === 'ListMarker') {
      const text = node.name?.value ?? '';

      // 순서 있는 목록의 "1. "은 읽고, 글머리 기호 "• "는 읽지 않는다.
      if (role === 'ListMarker' && !/[\p{L}\p{N}]/u.test(text)) {
        continue;
      }
      push({ type: 'text', node, text });
      continue;
    }
    if (role in CONTROL_ROLES) {
      if (role !== 'heading') {
        push({ type: 'control', node, role: CONTROL_ROLES[role] });
        continue;
      }

      // 제목 안의 링크 · 버튼은 제목 줄에서 함께 읽지만, Tab으로는 따로 옮겨 갈 수 있다.
      const focusables = findDescendants(node, byId, HEADING_FOCUS_ROLES).filter(
        (child) => readProperties(child).focusable === true
      );

      push({
        type: 'control',
        node,
        role: 'heading',
        hasLink: findDescendants(node, byId, new Set(['link'])).length > 0,
      });
      focusables.forEach((child) => {
        push({ type: 'nested', node: child, role: CONTROL_ROLES[child.role.value] });
      });
      continue;
    }
    if (role in CONTAINER_ROLES) {
      const name = clean(node.name?.value);
      const containerRole = CONTAINER_ROLES[role];

      if (name || !NAMED_ONLY_ROLES.has(containerRole)) {
        const start = push({
          type: 'start',
          node,
          role: containerRole,
          size: measureContainer(node, role, byId),
        });

        stack.push({ end: { ...start, type: 'end' } });
      }
    }

    pushChildren();
  }

  return items;
}

// 페이지 안에서 실행한다. 대본 줄을 누르면 미리보기에서 강조할 수 있도록 CSS selector를 만든다.
function describeDomNodesInPage(...domNodes) {
  function getCssSelector(el) {
    const path = [];

    while (el && el.nodeType === Node.ELEMENT_NODE) {
      let selector = el.nodeName.toLowerCase();

      if (el.id) {
        selector += '#' + CSS.escape(el.id);
        path.unshift(selector);
        break;
      }

      let sib = el;
      let nth = 1;

      while ((sib = sib.previousElementSibling)) {
        if (sib.nodeName.toLowerCase() === selector) {
          nth++;
        }
      }

      if (nth !== 1) {
        selector += ':nth-of-type(' + nth + ')';
      }
      path.unshift(selector);
      el = el.parentNode;
    }

    return path.join(' > ');
  }

  // shadow DOM 안 요소는 미리보기 문서에서 selector로 찾을 수 없으므로 바깥 호스트를 가리킨다.
  function getLightDomElement(el) {
    let current = el;
    let root = current.getRootNode();

    while (root instanceof ShadowRoot) {
      current = root.host;
      root = current.getRootNode();
    }

    return current;
  }

  function isInlineLevel(el) {
    const display = getComputedStyle(el).display;

    return display.startsWith('inline') || display === 'contents';
  }

  // 인라인 요소를 감싼 가장 가까운 블록
  function getBlockElement(el) {
    let current = el;

    while (
      current.parentElement &&
      current !== document.body &&
      ['inline', 'contents'].includes(getComputedStyle(current).display)
    ) {
      current = current.parentElement;
    }

    return current;
  }

  // 화면에서 같은 줄에 놓이는 단위. 글은 감싼 블록, 인라인 수준 요소는 부모의 블록, 블록 요소는 자기 자신이다.
  function getLineElement(el, isText) {
    if (isText) {
      return getBlockElement(el);
    }
    if (isInlineLevel(el) && el.parentElement) {
      return getBlockElement(el.parentElement);
    }

    return el;
  }

  return domNodes.map((domNode) => {
    if (!(domNode instanceof Node)) {
      return null;
    }

    const isText = domNode.nodeType !== Node.ELEMENT_NODE;
    const element = isText ? domNode.parentElement : domNode;

    if (!element) {
      return null;
    }

    const target = getLightDomElement(element);

    return {
      selector: getCssSelector(target),
      lineSelector: getCssSelector(getLineElement(target, isText)),
      current: element.getAttribute('aria-current'),
      inputType: element instanceof HTMLInputElement ? element.type : null,
      tagName: element.tagName.toLowerCase(),
      tabIndex: element.tabIndex,
    };
  });
}

async function describeDomNodes(client, items) {
  const objectIdByBackendId = new Map();
  const resolve = (backendNodeId) => {
    if (!objectIdByBackendId.has(backendNodeId)) {
      objectIdByBackendId.set(
        backendNodeId,
        client
          .send('DOM.resolveNode', { backendNodeId, objectGroup: OBJECT_GROUP })
          .then(({ object }) => (object?.subtype === 'node' ? object.objectId : null))
          .catch(() => null)
      );
    }

    return objectIdByBackendId.get(backendNodeId);
  };
  const objectIds = await Promise.all(
    items.map(async (item) => {
      for (const backendNodeId of item.domCandidates ?? []) {
        const objectId = await resolve(backendNodeId);

        if (objectId) {
          return objectId;
        }
      }

      return null;
    })
  );
  const infos = items.map(() => null);
  const resolvedIndexes = objectIds.flatMap((objectId, index) => (objectId ? [index] : []));

  for (let start = 0; start < resolvedIndexes.length; start += DESCRIBE_CHUNK_SIZE) {
    const chunk = resolvedIndexes.slice(start, start + DESCRIBE_CHUNK_SIZE);
    const { result, exceptionDetails } = await client.send('Runtime.callFunctionOn', {
      functionDeclaration: describeDomNodesInPage.toString(),
      objectId: objectIds[chunk[0]],
      arguments: chunk.map((index) => ({ objectId: objectIds[index] })),
      returnByValue: true,
    });

    // 페이지가 DOM API를 덮어써서 위치를 못 구해도 대본은 그대로 보여 준다. 강조만 빠진다.
    if (exceptionDetails) {
      console.warn('대본 줄의 DOM 위치를 찾지 못했습니다:', exceptionDetails.text);
      continue;
    }

    chunk.forEach((itemIndex, position) => {
      infos[itemIndex] = result.value?.[position] ?? null;
    });
  }

  return infos;
}

// 접근성 트리 노드와 DOM 정보를 screenReaderSpeech.js가 읽는 모양으로 바꾼다.
function toSpeechControl(item, info) {
  const { node } = item;
  const properties = readProperties(node);
  let role = item.role;

  if (role === 'button' && properties.pressed !== undefined) {
    role = 'toggleButton';
  }
  if (role === 'textbox' && info?.inputType === 'password') {
    role = 'password';
  } else if (role === 'textbox' && properties.multiline === true) {
    role = 'textarea';
  }
  if (role === 'combobox' && info?.tagName === 'select') {
    role = 'select';
  }

  return {
    role,
    name: clean(node.name?.value),
    value: VALUE_ROLES.has(role) ? clean(properties.valuetext ?? node.value?.value) : '',
    description: clean(node.description?.value),
    level: properties.level ?? 2,
    hasLink: Boolean(item.hasLink),
    current: info?.current,
    states: {
      checked: properties.checked,
      pressed: properties.pressed,
      expanded: properties.expanded,
      selected: properties.selected,
      haspopup: properties.hasPopup,
      required: properties.required === true,
      invalid: properties.invalid,
      readonly: properties.readonly === true,
      multiline: role === 'textarea',
      disabled: properties.disabled === true,
    },
  };
}

// Tab을 누를 때 옮겨 가는 순서. 양수 tabindex가 먼저 작은 순서대로, 그다음 tabindex=0이 문서 순서대로 온다.
function getFocusOrder(items, infos) {
  const candidates = items.flatMap((item, index) => {
    const tabIndex = infos[index]?.tabIndex;
    const isTarget = ['control', 'nested', 'start'].includes(item.type);

    return isTarget && readProperties(item.node).focusable === true && tabIndex >= 0 ? [index] : [];
  });
  const positive = candidates
    .filter((index) => infos[index].tabIndex > 0)
    .sort((a, b) => infos[a].tabIndex - infos[b].tabIndex || a - b);
  const zero = candidates.filter((index) => infos[index].tabIndex === 0);

  return new Map([...positive, ...zero].map((index, position) => [index, position + 1]));
}

// 여러 selector가 가리키는 요소를 모두 감싸는 가장 가까운 요소의 selector. 루트부터 같은 경로까지 자른다.
function getCommonSelector(selectors) {
  if (selectors.length === 0) {
    return '';
  }

  const [first, ...rest] = selectors.map((selector) => selector.split(' > '));
  let length = first.length;

  for (const segments of rest) {
    let index = 0;

    while (index < length && segments[index] === first[index]) {
      index += 1;
    }
    length = index;
  }

  return first.slice(0, length).join(' > ');
}

// 줄에서 바로 옮겨 갈 수 있는 대상. 줄과 같은 말 · 같은 위치면 생략해서 결과를 가볍게 한다.
function compactTargets(line) {
  const targets = line.targets.map((target) => {
    const compacted = { ...target };

    if (compacted.text === line.text) {
      delete compacted.text;
    }
    if (compacted.selector === line.selector) {
      delete compacted.selector;
    }

    return compacted;
  });

  return targets.length > 0 ? { ...line, targets } : { text: line.text, selector: line.selector };
}

// 펼친 항목을 대본 줄로 만든다. 같은 줄에 놓이는 글은 한 줄로 합치고,
// NVDA는 그 줄의 인라인 컨트롤까지 함께 읽는다.
function buildScript(items, infos, screenReader) {
  const focusOrder = getFocusOrder(items, infos);
  const mergeControls = mergesInlineControls(screenReader);
  const lines = [];
  let pending = null;
  let lastTargets = null;

  const pushLine = (text, selector, targets = []) => {
    if (text) {
      lines.push({ text, selector, targets });
      lastTargets = targets;
    }
  };
  const flush = () => {
    const text = clean(pending?.parts.join(''));

    if (text) {
      // 블록 전체가 아니라 합친 내용을 감싸는 요소만 강조한다. 예를 들어 main 안의 label 글은 label을 가리킨다.
      pushLine(text, getCommonSelector(pending.selectors) || pending.lineSelector, pending.targets);
    }
    pending = null;
  };
  const appendInline = ({ part, selector, lineSelector, targets = [] }) => {
    if (!(pending && lineSelector && pending.lineSelector === lineSelector)) {
      flush();
      pending = { parts: [], selectors: [], lineSelector, targets: [] };
    }
    pending.parts.push(part);
    // 인라인 요소 사이의 공백 글은 바깥 블록에 속하므로, 강조할 위치를 넓히지 않게 뺀다.
    if (clean(part) && selector) {
      pending.selectors.push(selector);
    }
    pending.targets.push(...targets);
    lastTargets = pending.targets;
  };

  items.forEach((item, index) => {
    const info = infos[index];
    const selector = info?.selector ?? '';

    if (item.type === 'document') {
      pushLine(speakDocument(screenReader, clean(item.node.name?.value)), '');
      return;
    }
    if (item.type === 'text') {
      appendInline({ part: item.text, selector, lineSelector: info?.lineSelector ?? '' });
      return;
    }
    if (item.type === 'break') {
      flush();
      return;
    }
    if (item.type === 'control' || item.type === 'nested') {
      const control = toSpeechControl(item, info);
      const order = focusOrder.get(index);
      const target = { text: speakControl(screenReader, control, 'jump'), selector };

      if (control.role === 'heading') {
        target.headingLevel = control.level;
      }
      if (order) {
        target.focusOrder = order;
      }

      const targets = target.headingLevel || target.focusOrder ? [target] : [];

      // 제목 안의 링크 · 버튼은 제목 줄에 Tab 대상으로만 붙인다.
      if (item.type === 'nested') {
        lastTargets?.push(...targets);
        return;
      }

      const text = speakControl(screenReader, control, 'read');
      const isInline = info?.lineSelector && info.lineSelector !== selector;

      if (mergeControls && isInline) {
        appendInline({ part: ` ${text} `, selector, lineSelector: info.lineSelector, targets });
      } else {
        flush();
        pushLine(text, selector, targets);
      }
      return;
    }
    if (item.type === 'start') {
      const container = { role: item.role, name: clean(item.node.name?.value), size: item.size };
      const order = focusOrder.get(index);
      const target = { text: speakContainerStart(screenReader, container, 'jump'), selector };

      if (LANDMARK_ROLES.has(item.role)) {
        target.landmark = true;
      }
      if (order) {
        target.focusOrder = order;
      }

      flush();
      pushLine(
        speakContainerStart(screenReader, container, 'read'),
        selector,
        target.landmark || target.focusOrder ? [target] : []
      );
      return;
    }
    if (item.type === 'end') {
      flush();
      pushLine(speakContainerEnd(screenReader, { role: item.role }), selector);
    }
  });
  flush();

  return lines.map(compactTargets);
}

export async function generateScreenReaderScript(page, screenReader) {
  const client = await page.createCDPSession();

  try {
    const { nodes } = await client.send('Accessibility.getFullAXTree');
    const items = linearizeTree(nodes);
    const infos = await describeDomNodes(client, items);

    return buildScript(items, infos, screenReader);
  } finally {
    await client.send('Runtime.releaseObjectGroup', { objectGroup: OBJECT_GROUP }).catch(() => {});
    await client.detach().catch(() => {});
  }
}
