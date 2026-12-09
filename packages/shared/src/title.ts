// 本地简要核心标题提炼算法（零延迟、零依赖，适用于 X.com 推文/长文与通用网页）

export interface ConciseTitleOptions {
  /** 显式文章标题（如 X Article 标题、HTML h1 或 document.title） */
  rawTitle?: string;
  /** 正文内容（用于当标题缺失或来自 X.com 整段截断标题时提炼主旨） */
  body?: string;
  /** 作者显示名或 handle（仅在正文完全为空时作为兜底，不强行拼入正常标题） */
  author?: string;
  /** 兜底 URL */
  fallbackUrl?: string;
  /** 目标最大字符数（默认 26，适用于推文与长段提炼） */
  maxLength?: number;
  /** 是否为明确的独立文章标题（如 X Article 专栏标题，允许保留更完整语义，默认上限 42） */
  isExplicitArticleTitle?: boolean;
}

/** 匹配 X / Twitter 浏览器默认标题外壳：如 `Momo on X: "正文内容..." / X` */
const X_DOC_TITLE_SHELL_REGEX =
  /^.+?\s+(?:on\s+X|在\s*X\s*上)\s*[:：]\s*["“「]?([\s\S]+?)["”」]?\s*(?:\/\s*X|\|\s*X)?$/i;

/** 匹配结尾站点名后缀：如 ` / X`、` - 知乎`、` | GitHub` */
const SITE_SUFFIX_REGEX = /\s*(?:\/\s*X|\|\s*X|\s+-\s+X)$/i;

/** 匹配显式主题框标记：【核心主题】、《主题》、「主题」 */
const EXPLICIT_TOPIC_REGEX = /[【\[《「]([^】\]》」]{4,28})[】\]》」]/;

/**
 * 清理文本中的噪声：URL、Markdown 语法、开头 @mention、孤立 #hashtag 与多余空白
 */
export function cleanTitleNoise(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    // 去掉 Markdown 标题前缀与粗体/链接外壳
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/[*_`~]/g, '')
    // 去掉裸 URL
    .replace(/https?:\/\/\S+/gi, ' ')
    // 去掉开头连续 @mention（如回复推文开头的 @alice @bob）
    .replace(/^(?:@[A-Za-z0-9_]+\s*)+/g, '')
    // 去掉孤立的 #话题标签（保留文本主体）
    .replace(/(?:^|\s)#[^\s#]+/g, ' ')
    // 去掉开头装饰性 Emoji、串推序号（如 "🧵 1/5 "）或项目符号
    .replace(
      /^(?:[\p{Emoji_Presentation}\p{Extended_Pictographic}]+\s*|\d+\s*\/\s*\d+\s*|\d+[.、)）]\s*|[•·\-—–>|｜]+\s*)+/gu,
      ''
    )
    // 合并空白
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * 按语义边界自然截断文本，避免生硬切在英文单词或标点中间
 */
export function truncateNaturally(text: string, maxLength: number): string {
  const clean = text.trim();
  if (clean.length <= maxLength) return clean;

  const slice = clean.slice(0, maxLength);
  // 优先回退到靠后的语义分隔符（逗号、顿号、冒号、分号、破折号、空格）
  const minKeep = Math.floor(maxLength * 0.55);
  let cutPos = -1;
  for (let i = slice.length - 1; i >= minKeep; i--) {
    const ch = slice[i];
    if (/[，,、：:；;—\-–|｜/ ]/.test(ch)) {
      cutPos = i;
      break;
    }
  }

  const base = (cutPos > 0 ? slice.slice(0, cutPos) : slice)
    .replace(/[，,、：:；;—\-–|｜/。\s.!?！？]+$/g, '')
    .trim();
  return `${base || slice.trim()}…`;
}

/**
 * 从多行正文/长句中提炼出单句精炼核心标题
 */
function distillFromText(rawText: string, maxLength: number): string {
  // 过滤引用块与空行，取有效首段与前几行
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('>'));

  if (lines.length === 0) return '';

  const firstLine = cleanTitleNoise(lines[0]);
  const fullHead = cleanTitleNoise(lines.slice(0, 3).join(' '));
  const target = firstLine.length >= 4 ? firstLine : fullHead;
  if (!target) return '';

  // 1. 若首段存在明确的【核心主题】或《主题》，直接作为精炼核心标题
  const topicMatch = target.match(EXPLICIT_TOPIC_REGEX);
  if (topicMatch && topicMatch[1]) {
    const topic = cleanTitleNoise(topicMatch[1]);
    if (topic.length >= 4) {
      return truncateNaturally(topic, maxLength);
    }
  }

  // 2. 若首行本身就是一条干净的短标题行（<= maxLength），直接采用
  if (firstLine.length >= 4 && firstLine.length <= maxLength) {
    return firstLine.replace(/[。！!？?：:；;，,]+$/g, '').trim();
  }

  // 3. 按句末标点拆出第一句主旨句（。！？!?;）
  const sentenceParts = target
    .split(/[。！？!?；;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const primarySentence = sentenceParts[0] || target;
  if (primarySentence.length <= maxLength) {
    return primarySentence.replace(/[，,、：:]+$/g, '').trim();
  }

  // 4. 若第一句含「主题：展开说明」结构且冒号前主题清晰（5~maxLength 字），直接取主题部分
  const colonIdx = primarySentence.search(/[：:]/);
  if (colonIdx >= 5 && colonIdx <= maxLength) {
    const beforeColon = primarySentence.slice(0, colonIdx).trim();
    // 排除纯时间或单字母前缀，确认是有效中文/英文主题词
    if (beforeColon.length >= 5 && !/^\d+$/.test(beforeColon)) {
      return beforeColon;
    }
  }

  // 5. 兜底按语义边界自然截断至 maxLength
  return truncateNaturally(primarySentence, maxLength);
}

/**
 * 统一提炼简要核心标题：
 * - 自动剥离 X.com 的 `Author on X: "..." / X` 外壳
 * - 不强行拼接作者名前缀（飞书表格已有独立「作者」列）
 * - 默认将推文/正文压缩至 <= 26 字的精炼短标题
 */
export function extractConciseTitle(options: ConciseTitleOptions): string {
  const maxLength = options.maxLength ?? (options.isExplicitArticleTitle ? 42 : 26);

  // 情况 A：明确的独立文章标题（如 X Article 专栏标题 / Readability 标题）
  if (options.isExplicitArticleTitle && options.rawTitle?.trim()) {
    const cleanedArticleTitle = cleanTitleNoise(options.rawTitle.replace(SITE_SUFFIX_REGEX, ''));
    if (cleanedArticleTitle.length >= 2) {
      return truncateNaturally(cleanedArticleTitle, maxLength);
    }
  }

  // 情况 B：优先从正文提炼核心主旨（避免使用超长或带外壳的 document.title）
  if (options.body && options.body.trim().length > 0) {
    const fromBody = distillFromText(options.body, maxLength);
    if (fromBody.length >= 2) {
      return fromBody;
    }
  }

  // 情况 C：从 rawTitle 剥离 X.com 外壳后再提炼
  if (options.rawTitle && options.rawTitle.trim().length > 0) {
    const trimmedRaw = options.rawTitle.trim();
    const xShellMatch = trimmedRaw.match(X_DOC_TITLE_SHELL_REGEX);
    const unwrapped = xShellMatch?.[1]
      ? xShellMatch[1]
      : trimmedRaw.replace(SITE_SUFFIX_REGEX, '');
    const fromTitle = distillFromText(unwrapped, maxLength);
    if (fromTitle.length >= 2) {
      return fromTitle;
    }
  }

  // 情况 D：正文与标题均空时的安全兜底
  if (options.author?.trim()) {
    return `${options.author.trim()} 的分享`.slice(0, maxLength);
  }
  return (options.fallbackUrl || '未命名收藏').slice(0, 120);
}
