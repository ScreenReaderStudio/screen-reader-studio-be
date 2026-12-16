// 스크린 리더별로 무엇을 어떤 순서로 말하는지 정한다.
//
// 단어 출처
// - VoiceOver: macOS 15.5의 한국어 문구 표. 역할 이름은 HIServices RoleDescriptions.loctable과
//   WebCore ko.lproj/Localizable.strings에서, 상태 · 머리말 · 목록 문구는 ScreenReader.framework의
//   SCRGeneral · SCRElement · SCRWebArea.loctable에서 가져왔다. 표에서 찾지 못한 역할은 역할 단어 없이 읽는다.
// - NVDA: nvaccess/nvda 저장소의 source/locale/ko/LC_MESSAGES/nvda.po.
//
// 읽는 순서 출처
// - NVDA: source/speech/speech.py의 getControlFieldSpeech와 _shouldSpeakContentFirst,
//   상태는 source/controlTypes/processAndLabelStates.py를 따랐다.
// - VoiceOver: 아직 실측하지 않았다. 역할 → 이름 → 값 → 상태 순서로 둔다.

const NVDA_CONTENT_ROLES = new Set([
  'link',
  'button',
  'toggleButton',
  'disclosure',
  'image',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'separator',
  'frame',
  'heading',
]);

// NVDA가 "체크 안 함"처럼 부정 상태도 말하는 역할 (processAndLabelStates._processNegativeStates)
const NVDA_NEGATIVE_CHECKED_ROLES = new Set(['checkbox', 'radio', 'menuitemcheckbox']);
// NVDA가 읽기 전용을 말하는 역할 (processAndLabelStates._processPositiveStates)
const NVDA_READONLY_ROLES = new Set(['textbox', 'textarea', 'searchbox', 'password', 'checkbox']);
const POPUP_ROLES = new Set(['button', 'toggleButton', 'link', 'menuitem']);
const SELECTED_ROLES = new Set(['tab', 'option']);

const VOICEOVER = {
  separator: ', ',
  document: 'HTML 콘텐츠',
  roles: {
    link: '링크',
    button: '버튼',
    toggleButton: '토글 버튼',
    disclosure: '펼침 삼각형',
    checkbox: '체크상자',
    radio: '라디오 버튼',
    switch: '스위치',
    textbox: '텍스트 필드',
    textarea: '텍스트 엔트리 영역',
    searchbox: '텍스트 필드 검색',
    password: '보안 텍스트 필드',
    select: '팝업 버튼',
    combobox: '콤보 상자',
    slider: '슬라이더',
    spinbutton: '스테퍼',
    image: '이미지',
    menuitem: '메뉴 항목',
    menuitemcheckbox: '메뉴 항목',
    menuitemradio: '메뉴 항목',
    tab: '탭',
    option: '',
    progressbar: '진행 과정 표시기',
    meter: '레벨 표시기',
    separator: '구분 표시',
    frame: '프레임',
    date: '날짜 필드',
    dateTime: '날짜 및 시간 필드',
    time: '시간 필드',
    color: '색상 저장소',
  },
  containers: {
    banner: '배너',
    navigation: '탐색',
    main: '메인',
    contentinfo: '콘텐츠 정보',
    complementary: '보조',
    search: '검색',
    form: '형식',
    region: '영역',
    group: '그룹',
    radiogroup: '라디오 그룹',
    list: '목록',
    listbox: '목록',
    table: '표',
    tree: '윤곽체',
    dialog: '웹 대화상자',
    alertdialog: '웹 경고 대화상자',
    article: '기사',
    figure: '그림',
    blockquote: '블록 인용',
    tablist: '탭 그룹',
    toolbar: '도구 막대',
    menu: '메뉴',
    menubar: '메뉴 막대',
  },
  states: {
    checked: { true: '선택됨', false: '선택 해제됨', mixed: '섞여있음' },
    switch: { true: '켬', false: '끔' },
    pressed: { true: '켬', false: '끔', mixed: '섞여있음' },
    expanded: { true: '확장됨', false: '축소됨' },
    selected: '선택됨',
    disabled: '비활성화됨',
    required: '필수 사항',
    invalid: {
      true: '유효하지 않은 데이터',
      spelling: '유효하지 않은 맞춤법',
      grammar: '유효하지 않은 문법',
    },
    readonly: '',
    multiline: '',
    haspopup: {
      true: '팝업 있음',
      menu: '팝업 있음',
      listbox: '팝업 있음',
      dialog: '팝업 있음',
      grid: '팝업 있음',
      tree: '팝업 있음',
    },
    current: {
      true: '현재 항목',
      page: '현재 페이지',
      step: '현재 단계',
      location: '현재 위치',
      date: '현재 날짜',
      time: '현재 시간',
    },
  },
  heading: (level) => `머리말 단계 ${level}`,
  listSize: (count) => `${count} 항목`,
  tableSize: (rows, columns) => [`${rows}행`, `${columns}열`],
  end: (roleText) => `${roleText}의 끝`,
};

const NVDA = {
  separator: ' ',
  document: '문서',
  roles: {
    link: '링크',
    button: '버튼',
    toggleButton: '전환 버튼',
    disclosure: '버튼',
    checkbox: '체크상자',
    radio: '라디오 버튼',
    switch: '스위치',
    textbox: '입력란',
    textarea: '입력란',
    searchbox: '입력란',
    password: '암호 입력란',
    select: '콤보상자',
    combobox: '콤보상자',
    slider: '슬라이더',
    spinbutton: '값조절기',
    image: '그래픽',
    menuitem: '메뉴 항목',
    menuitemcheckbox: '체크 메뉴 항목',
    menuitemradio: '라디오 메뉴 항목',
    tab: '탭',
    option: '목록항목',
    progressbar: '진행률 막대',
    meter: '',
    separator: '구분선',
    frame: '프레임',
    date: '날짜 입력란',
    dateTime: '날짜 입력란',
    time: '날짜 입력란',
    color: '색상 선택기',
  },
  // 랜드마크는 "탐색 랜드마크"처럼 랜드마크 이름 뒤에 "랜드마크"를 붙여 읽는다 (speech.py getControlFieldSpeech).
  landmarks: {
    banner: '배너',
    navigation: '탐색',
    main: '주요 내용',
    contentinfo: '콘텐츠 정보',
    complementary: '보조 정보',
    search: '검색',
    form: '서식',
  },
  landmarkSuffix: '랜드마크',
  containers: {
    region: '영역',
    group: '그룹',
    radiogroup: '그룹',
    list: '목록',
    listbox: '목록',
    table: '표',
    tree: '트리뷰',
    dialog: '대화상자',
    alertdialog: '대화상자',
    article: '아티클',
    figure: '피규어',
    blockquote: '인용문',
    tablist: '탭 컨트롤',
    toolbar: '도구 모음',
    menu: '메뉴',
    menubar: '메뉴 모음',
  },
  states: {
    checked: { true: '체크함', false: '체크 안 함', mixed: '일부 체크함' },
    switch: { true: '켬', false: '끔' },
    pressed: { true: '눌림', false: '눌리지 않음' },
    expanded: { true: '확장됨', false: '축소됨' },
    selected: '선택됨',
    disabled: '사용불가',
    required: '필요함',
    invalid: { true: '입력 오류', spelling: '철자 오류', grammar: '문법 오류' },
    readonly: '읽기 전용',
    multiline: '여러줄 입력',
    haspopup: {
      true: '하위 메뉴',
      menu: '하위 메뉴',
      listbox: '목록 열기',
      dialog: '대화상자 열기',
      grid: '그리드 열기',
      tree: '트리 열기',
    },
    current: {
      true: '현재 항목',
      page: '현재 페이지',
      step: '현재 단계',
      location: '현재 위치',
      date: '현재 날짜',
      time: '현재 시간',
    },
  },
  heading: '제목',
  level: (level) => `수준 ${level}`,
  listSize: (count) => `항목 수 ${count}개`,
  tableSize: (rows, columns) => [`행 ${rows}개, 열 ${columns}개`],
  end: (roleText) => `${roleText} 끝`,
};

const VOCABULARIES = { voiceover: VOICEOVER, nvda: NVDA };

function getVocabulary(screenReader) {
  return VOCABULARIES[screenReader] ?? VOICEOVER;
}

function join(vocabulary, parts) {
  return parts
    .flat(Infinity)
    .filter((part) => typeof part === 'string' && part.trim())
    .join(vocabulary.separator);
}

function readStates(vocabulary, screenReader, control) {
  const { role, states } = control;
  const words = vocabulary.states;
  const result = [];
  const isNvda = screenReader === 'nvda';

  if (states.checked !== undefined) {
    const table = role === 'switch' ? words.switch : words.checked;
    const value = String(states.checked);
    const speaksNegative = !isNvda || NVDA_NEGATIVE_CHECKED_ROLES.has(role) || role === 'switch';

    if (value !== 'false' || speaksNegative) {
      result.push(table[value]);
    }
  }
  if (states.pressed !== undefined) {
    result.push(words.pressed[String(states.pressed)]);
  }
  if (states.expanded !== undefined && !(isNvda && role === 'menuitem' && states.haspopup)) {
    result.push(words.expanded[String(Boolean(states.expanded))]);
  }
  if (states.selected === true && SELECTED_ROLES.has(role) && !(isNvda && role === 'option')) {
    result.push(words.selected);
  }
  if (states.haspopup && states.haspopup !== 'false' && POPUP_ROLES.has(role)) {
    result.push(words.haspopup[String(states.haspopup)]);
  }
  if (states.required) {
    result.push(words.required);
  }
  if (states.invalid && states.invalid !== 'false') {
    result.push(words.invalid[states.invalid] ?? words.invalid.true);
  }
  if (states.readonly && (!isNvda || NVDA_READONLY_ROLES.has(role))) {
    result.push(words.readonly);
  }
  if (states.multiline) {
    result.push(words.multiline);
  }
  if (states.disabled) {
    result.push(words.disabled);
  }

  return result;
}

function readCurrent(vocabulary, current) {
  if (!current || current === 'false') {
    return [];
  }

  return [vocabulary.states.current[current] ?? vocabulary.states.current.true];
}

// mode: 'read'는 화살표로 차례대로 읽을 때, 'jump'는 Tab이나 제목 · 랜드마크 단축키로 바로 옮겨 갔을 때.
export function speakControl(screenReader, control, mode = 'read') {
  const vocabulary = getVocabulary(screenReader);
  const { role, name, value, description, level, hasLink } = control;
  const states = readStates(vocabulary, screenReader, control);
  const current = readCurrent(vocabulary, control.current);
  const shownValue = role === 'password' ? '' : value;
  // NVDA는 설명(aria-describedby · title)을 Tab이나 단축키로 옮겨 갔을 때만 읽는다 (speech.py reportObjectDescriptions).
  const readsDescription = screenReader !== 'nvda' || mode === 'jump';
  const shownDescription =
    readsDescription && description && description !== name ? description : '';

  if (screenReader !== 'nvda') {
    const roleText =
      role === 'heading'
        ? [vocabulary.heading(level), hasLink ? vocabulary.roles.link : '']
        : vocabulary.roles[role];

    return join(vocabulary, [roleText, name, shownValue, states, current, shownDescription]);
  }

  if (role === 'heading') {
    const roleText = [vocabulary.heading, vocabulary.level(level)];
    const link = hasLink ? vocabulary.roles.link : '';

    return mode === 'jump'
      ? join(vocabulary, [name, roleText, states, shownDescription])
      : join(vocabulary, [roleText, states, shownDescription, link, name]);
  }

  const roleText = vocabulary.roles[role];

  // 입력란 · 체크상자처럼 이름이 내용으로 렌더링되지 않는 컨트롤은 이름을 먼저 읽는다.
  if (!NVDA_CONTENT_ROLES.has(role)) {
    return join(vocabulary, [name, roleText, states, current, shownValue, shownDescription]);
  }

  // 링크는 상태를 역할보다 먼저 읽는다 (speakStatesFirst).
  const roleAndStates = role === 'link' ? [states, roleText] : [roleText, states];

  // 화살표로 읽을 때는 역할을 먼저, Tab이나 단축키로 옮겨 갔을 때는 내용(이름)을 먼저 읽는다.
  return mode === 'jump'
    ? join(vocabulary, [name, roleAndStates, current, shownValue, shownDescription])
    : join(vocabulary, [roleAndStates, current, shownValue, shownDescription, name]);
}

function getContainerRoleText(vocabulary, screenReader, role) {
  if (screenReader === 'nvda' && role in vocabulary.landmarks) {
    return `${vocabulary.landmarks[role]} ${vocabulary.landmarkSuffix}`;
  }

  return vocabulary.containers[role] ?? '';
}

export function speakContainerStart(screenReader, container, mode = 'read') {
  const vocabulary = getVocabulary(screenReader);
  const { role, name, size } = container;
  const roleText = getContainerRoleText(vocabulary, screenReader, role);
  const sizeText = [];

  if (mode === 'read' && size?.items) {
    sizeText.push(vocabulary.listSize(size.items));
  }
  if (mode === 'read' && size?.rows) {
    sizeText.push(...vocabulary.tableSize(size.rows, size.columns));
  }

  if (screenReader === 'nvda') {
    return join(vocabulary, [name, roleText, sizeText]);
  }

  return join(vocabulary, [roleText, name, sizeText]);
}

export function speakContainerEnd(screenReader, container) {
  const vocabulary = getVocabulary(screenReader);
  const roleText = getContainerRoleText(vocabulary, screenReader, container.role);

  return roleText ? vocabulary.end(roleText) : '';
}

export function speakDocument(screenReader, title) {
  const vocabulary = getVocabulary(screenReader);

  return screenReader === 'nvda'
    ? join(vocabulary, [title, vocabulary.document])
    : join(vocabulary, [vocabulary.document, title]);
}

export function getSeparator(screenReader) {
  return getVocabulary(screenReader).separator;
}

// 같은 줄로 이어 읽는 단위. NVDA는 화면 배치대로 한 줄에 있는 글과 인라인 컨트롤을 함께 읽고,
// VoiceOver는 글 덩어리와 컨트롤을 하나씩 옮겨 가며 읽는다.
export function mergesInlineControls(screenReader) {
  return screenReader === 'nvda';
}
