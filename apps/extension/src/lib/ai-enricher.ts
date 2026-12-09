// 可选 AI 精简核心标题、摘要与内容分类推荐钩子（默认关闭，兼容 DeepSeek / Gemini / OpenAI 协议）
import type { AiConfig } from '@clipper/shared';

export interface EnrichInput {
  title: string;
  content: string;
  existingTags: string[];
  existingCategories?: string[];
}

export interface EnrichResult {
  /** 15~22 字简要核心标题 */
  refinedTitle?: string;
  /** 不超过 80 字核心摘要 */
  aiSummary?: string;
  /** 从用户已有「内容分类」中推荐的最匹配单一分类 */
  suggestedCategory?: string;
  /** 最多 3 个简短标签 */
  suggestedTags?: string[];
}

const AI_TIMEOUT_MS = 15_000;

/**
 * 从可能包裹了 ```json ... ``` 的模型输出中安全提取 JSON 对象
 */
function parseJsonSafely(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * 调用用户自配的 OpenAI 兼容接口提炼核心标题、摘要、推荐分类与标签
 * 任何网络超时、权限未授或格式错误均静默降级返回空对象，绝不阻断飞书入库
 */
export async function enrichContentWithAi(
  input: EnrichInput,
  aiConfig: AiConfig,
  fetchImpl: typeof fetch = fetch
): Promise<EnrichResult> {
  if (!aiConfig.enabled || !aiConfig.baseUrl || !aiConfig.apiKey || !input.content.trim()) {
    return {};
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  try {
    const endpoint = `${aiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const categoriesHint = input.existingCategories?.length
      ? input.existingCategories.join('、')
      : 'AI技术类、生图提示词类、生视频提示词类、爆款选题文章、免费资源类';

    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aiConfig.apiKey}`,
      },
      body: JSON.stringify({
        model: aiConfig.model || 'deepseek-chat',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '你是个人知识库整理助手。请用简体中文对给定文章/推文输出严格 JSON：' +
              '{"title":"12到22字高度概括的核心标题，不要包含作者名和引号","summary":"不超过80字的核心摘要","category":"从候选内容分类中精选1个最匹配的类目，若全不相关则留空字符串","tags":["最多3个简短标签"]}。',
          },
          {
            role: 'user',
            content:
              `候选内容分类：${categoriesHint}\n` +
              `已有标签：${input.existingTags.join(', ')}\n` +
              `原始标题：${input.title}\n` +
              `正文：${input.content.slice(0, 4000)}`,
          },
        ],
      }),
    });

    if (!resp.ok) {
      return {};
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content;
    if (!rawContent) return {};

    const parsed = parseJsonSafely(rawContent);
    if (!parsed) return {};

    const refinedTitle =
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim().replace(/^["“「]|["”」]$/g, '').slice(0, 60)
        : undefined;

    const aiSummary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 2000)
        : undefined;

    const rawCategory = typeof parsed.category === 'string' ? parsed.category.trim() : '';
    const suggestedCategory =
      rawCategory &&
      (!input.existingCategories?.length || input.existingCategories.includes(rawCategory))
        ? rawCategory
        : undefined;

    const suggestedTags = Array.isArray(parsed.tags)
      ? parsed.tags
          .map((t) => (typeof t === 'string' ? t.trim() : ''))
          .filter((t) => t.length > 0 && t.length <= 30)
          .slice(0, 3)
      : undefined;

    return { refinedTitle, aiSummary, suggestedCategory, suggestedTags };
  } catch (err) {
    console.warn('[FeishuClipper][AI] 自动提炼失败，已静默降级跳过:', err);
    return {};
  } finally {
    clearTimeout(timer);
  }
}
