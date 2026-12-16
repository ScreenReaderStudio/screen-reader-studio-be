// 스크린 리더는 DOM을 직접 읽지 않고, 브라우저가 DOM으로 만든 접근성 트리를 읽는다.
// 그래서 대본도 Chrome이 계산한 접근성 트리를 원본으로 만든다. 역할 · 이름 · 상태 · 숨김 여부를
// 브라우저가 표준 규칙(HTML-AAM, accname)대로 계산하므로 여기서 다시 추측하지 않는다.

const OBJECT_GROUP = 'screen-reader-script';
const DESCRIBE_CHUNK_SIZE = 500;

// 한 줄로 읽고 자식은 다시 읽지 않는 역할. 이름이 자식 글자로 계산되므로 자식까지 읽으면 같은 말이 두 번 나온다.
const CONTROL_ROLE_LABELS = {
  link: '링크',
  button: '버튼',
  DisclosureTriangle: '버튼',
  checkbox: '체크박스',
  radio: '라디오 버튼',
  switch: '스위치',
  textbox: '입력창',
  searchbox: '검색 입력창',
  combobox: '콤보 상자',
  slider: '슬라이더',
  spinbutton: '스핀 버튼',
  image: '이미지',
  img: '이미지',
  menuitem: '메뉴 항목',
  menuitemcheckbox: '메뉴 항목 체크박스',
  menuitemradio: '메뉴 항목 라디오 버튼',
  tab: '탭',
  option: '옵션',
  progressbar: '진행 표시기',
  meter: '미터',
  separator: '구분선',
  Iframe: '프레임',
};

// 들어갈 때 알리는 영역과 구조. 안의 내용은 이어서 한 줄씩 읽는다.
const CONTAINER_ROLE_LABELS = {
  banner: '배너',
  navigation: '네비게이션',
  main: '메인 콘텐츠',
  contentinfo: '콘텐츠 정보',
  complementary: '보충 콘텐츠',
  search: '검색',
  form: '폼',
  region: '영역',
  group: '그룹',
  radiogroup: '라디오 그룹',
  list: '목록',
  listbox: '목록 상자',
  table: '표',
  grid: '표',
  treegrid: '표',
  tree: '트리',
  dialog: '대화상자',
  alertdialog: '경고 대화상자',
  article: '아티클',
  figure: '그림',
  blockquote: '인용',
  tablist: '탭 목록',
  toolbar: '도구 막대',
  menu: '메뉴',
  menubar: '메뉴 막대',
};

// 이름이 있을 때만 알리는 역할. 이름 없는 form은 랜드마크가 아니고, 이름 없는 section은 Chrome이 region으로 만들지 않는다.
const NAMED_ONLY_ROLES = new Set(['form', 'region', 'group', 'radiogroup']);

// 읽지 않는 노드. InlineTextBox는 StaticText를 줄 단위로 나눈 조각이고, caption은 이미 표 이름으로 읽는다.
const SKIPPED_ROLES = new Set(['InlineTextBox', 'caption', 'MenuListPopup']);

const VALUE_ROLES = new Set([
  'textbox',
  'searchbox',
  'combobox',
  'slider',
  'spinbutton',
  'progressbar',
  'meter',
]);
const SELECTABLE_ROLES = new Set(['tab', 'option', 'treeitem', 'gridcell', 'row']);
const EDITABLE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
const TABLE_ROLES = new Set(['table', 'grid', 'treegrid']);
const CELL_ROLES = new Set(['cell', 'gridcell', 'columnheader', 'rowheader']);

const CHECKED_WORDS = { true: '선택됨', false: '선택 안 됨', mixed: '부분 선택됨' };
const SWITCH_WORDS = { true: '켬', false: '끔' };
const PRESSED_WORDS = { true: '눌림', false: '눌리지 않음', mixed: '부분 눌림' };
const CURRENT_WORDS = {
  page: '현재 페이지',
  step: '현재 단계',
  location: '현재 위치',
  date: '현재 날짜',
  time: '현재 시간',
};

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

function describeContainerSize(node, role, byId) {
  if (role === 'list') {
    const count = findDescendants(node, byId, new Set(['listitem']), new Set(['list'])).length;

    return count > 0 ? `항목 ${count}개` : '';
  }
  if (role === 'listbox') {
    const count = findDescendants(node, byId, new Set(['option']), new Set(['listbox'])).length;

    return count > 0 ? `항목 ${count}개` : '';
  }
  if (TABLE_ROLES.has(role)) {
    const rows = findDescendants(node, byId, new Set(['row']), TABLE_ROLES);
    const columns = Math.max(
      0,
      ...rows.map((row) => findDescendants(row, byId, CELL_ROLES).length)
    );

    return rows.length > 0 ? `행 ${rows.length}개, 열 ${columns}개` : '';
  }

  return '';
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
  const stack = root ? [root] : [];

  while (stack.length > 0) {
    const node = stack.pop();
    const role = node.role?.value;
    const pushChildren = () => {
      for (let index = (node.childIds?.length ?? 0) - 1; index >= 0; index -= 1) {
        const child = byId.get(node.childIds[index]);

        if (child) {
          stack.push(child);
        }
      }
    };
    const push = (item) =>
      items.push({ ...item, node, domCandidates: getDomCandidates(node, byId) });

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
      push({ type: 'text', text });
      continue;
    }
    if (role === 'heading') {
      const hasLink = findDescendants(node, byId, new Set(['link'])).length > 0;

      push({ type: 'control', role, hasLink });
      continue;
    }
    if (role in CONTROL_ROLE_LABELS) {
      push({ type: 'control', role });
      continue;
    }
    if (role in CONTAINER_ROLE_LABELS) {
      const name = clean(node.name?.value);

      if (name || !NAMED_ONLY_ROLES.has(role)) {
        push({ type: 'container', role, size: describeContainerSize(node, role, byId) });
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

  // 인라인 요소의 글은 같은 블록 안에서 한 줄로 이어 읽으므로, 글을 감싼 가장 가까운 블록을 찾는다.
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

  return domNodes.map((domNode) => {
    if (!(domNode instanceof Node)) {
      return null;
    }

    const element = domNode.nodeType === Node.ELEMENT_NODE ? domNode : domNode.parentElement;

    if (!element) {
      return null;
    }

    const target = getLightDomElement(element);

    return {
      selector: getCssSelector(target),
      blockSelector: getCssSelector(getBlockElement(target)),
      current: element.getAttribute('aria-current'),
      inputType: element instanceof HTMLInputElement ? element.type : null,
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

function readStates(role, properties, current) {
  const states = [];

  if (properties.checked !== undefined) {
    const words = role === 'switch' ? SWITCH_WORDS : CHECKED_WORDS;
    const word = words[String(properties.checked)];

    if (word) {
      states.push(word);
    }
  }
  if (properties.pressed !== undefined && PRESSED_WORDS[String(properties.pressed)]) {
    states.push(PRESSED_WORDS[String(properties.pressed)]);
  }
  if (properties.expanded !== undefined) {
    states.push(properties.expanded ? '펼쳐짐' : '접힘');
  }
  if (properties.selected === true && SELECTABLE_ROLES.has(role)) {
    states.push('선택됨');
  }
  if (current && current !== 'false') {
    states.push(CURRENT_WORDS[current] ?? '현재 항목');
  }
  if (properties.required === true) {
    states.push('필수');
  }
  if (properties.invalid !== undefined && String(properties.invalid) !== 'false') {
    states.push('잘못된 입력');
  }
  if (properties.readonly === true && EDITABLE_ROLES.has(role)) {
    states.push('읽기 전용');
  }
  if (properties.disabled === true) {
    states.push('사용 불가');
  }

  return states;
}

// VoiceOver는 역할을 먼저, NVDA는 이름을 먼저 읽는다.
function formatLine(screenReader, roleText, name, details) {
  const head = screenReader === 'nvda' ? [name, roleText] : [roleText, name];

  return [...head, ...details].filter(Boolean).join(', ');
}

function formatControl(item, info, screenReader) {
  const { node, role } = item;
  const properties = readProperties(node);
  const isPassword = info?.inputType === 'password';
  let roleText = CONTROL_ROLE_LABELS[role];

  if (role === 'heading') {
    roleText = `제목 레벨 ${properties.level ?? 2}${item.hasLink ? ', 링크' : ''}`;
  }
  if (isPassword) {
    roleText = '보안 입력창';
  }

  const details = [];
  const value = clean(properties.valuetext ?? node.value?.value);

  if (VALUE_ROLES.has(role) && value && !isPassword) {
    details.push(`현재 값: ${value}`);
  }
  details.push(...readStates(role, properties, info?.current));

  const name = clean(node.name?.value);
  const description = clean(node.description?.value);

  if (description && description !== name) {
    details.push(description);
  }

  return formatLine(screenReader, roleText, name, details);
}

function formatContainer(item, screenReader) {
  const roleText = CONTAINER_ROLE_LABELS[item.role];

  return formatLine(screenReader, roleText, clean(item.node.name?.value), [item.size]);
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

// 펼친 항목을 대본 줄로 만든다. 같은 블록 안에서 이어지는 글은 한 줄로 합친다.
function buildScript(items, infos, screenReader) {
  const script = [];
  let pendingText = null;
  const flushText = () => {
    const text = clean(pendingText?.parts.join(''));

    if (text) {
      // 블록 전체가 아니라 합친 글을 감싸는 요소만 강조한다. 예를 들어 main 안의 label 글은 label을 가리킨다.
      const selector = getCommonSelector(pendingText.selectors) || pendingText.blockSelector;

      script.push({ text, selector });
    }
    pendingText = null;
  };

  items.forEach((item, index) => {
    const info = infos[index];

    if (item.type === 'text') {
      const blockSelector = info?.blockSelector ?? '';
      // 인라인 요소 사이의 공백 글은 바깥 블록에 속하므로, 강조할 위치를 넓히지 않게 뺀다.
      const selectors = clean(item.text) && info?.selector ? [info.selector] : [];

      if (pendingText && blockSelector && pendingText.blockSelector === blockSelector) {
        pendingText.parts.push(item.text);
        pendingText.selectors.push(...selectors);
      } else {
        flushText();
        pendingText = { parts: [item.text], selectors, blockSelector };
      }
      return;
    }

    flushText();

    if (item.type === 'control') {
      script.push({
        text: formatControl(item, info, screenReader),
        selector: info?.selector ?? '',
      });
    }
    if (item.type === 'container') {
      script.push({ text: formatContainer(item, screenReader), selector: info?.selector ?? '' });
    }
  });
  flushText();

  return script;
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
