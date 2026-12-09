// 本地简要核心标题提炼算法单元测试
import { describe, expect, it } from 'vitest';
import { cleanTitleNoise, extractConciseTitle, truncateNaturally } from '../src/title.js';

describe('extractConciseTitle 简要核心标题提炼', () => {
  it('彻底剥离 X.com 浏览器默认长标题外壳并压缩至 26 字内', () => {
    const title = extractConciseTitle({
      rawTitle:
        'Momo Nifty on X: "今天深度拆解了 2026 年最值得关注的 AI Agent 商业变现路径，包含完整提示词模板和免费部署工具清单，建议直接收藏反复看！https://t.co/xyz #AI #Agent" / X',
      maxLength: 26,
    });
    expect(title).not.toContain('on X');
    expect(title).not.toContain('Momo Nifty');
    expect(title).not.toContain('https://');
    expect(title).not.toContain('#AI');
    expect(title.length).toBeLessThanOrEqual(27); // 含可选省略号
    expect(title).toContain('2026 年最值得关注的 AI');
    // 不会把英文词 Agent 生硬切成残词
    expect(title).not.toMatch(/AI\s+Ag/);
  });

  it('优先提取【主题】或《主题》显式标题框内容', () => {
    const title = extractConciseTitle({
      body: '🔥 刚整理完一份超全合集【Midjourney 电影感生图提示词指南】，包含 50 组镜头参数与光线关键词，建议收藏。',
    });
    expect(title).toBe('Midjourney 电影感生图提示词指南');
  });

  it('首行本身是干净短标题时直接完整保留且不加作者前缀', () => {
    const title = extractConciseTitle({
      body: '零服务器架构的 5 个核心收益\n\n第一，无需维护任何后端节点...',
      author: 'Momo Nifty',
    });
    expect(title).toBe('零服务器架构的 5 个核心收益');
  });

  it('存在「主题：展开说明」结构且冒号前主题清晰时提取冒号前核心主题', () => {
    const title = extractConciseTitle({
      body: 'Runway Gen-4 运镜提示词手册：今天把过去一个月测试过的 30 组航拍、推轨与希区柯克变焦提示词全部整理出来分享给大家。',
    });
    expect(title).toBe('Runway Gen-4 运镜提示词手册');
  });

  it('长首句按语义分隔符自然截断，不出现裸链接或开头 @mention', () => {
    const title = extractConciseTitle({
      body: '@someone @bob 刚发现一个完全免费开源的本地向量检索神器，支持离线索引十万篇 Markdown 笔记，速度极快 https://github.com/example/repo #开源',
    });
    expect(title.startsWith('@')).toBe(false);
    expect(title).not.toContain('https://');
    expect(title.length).toBeLessThanOrEqual(27);
  });

  it('显式 X Article 专栏长标题允许保留完整语义至 42 字', () => {
    const title = extractConciseTitle({
      rawTitle: '从零搭建个人 AI 知识库与飞书多维表格自动化工作流完整实战指南',
      isExplicitArticleTitle: true,
    });
    expect(title).toBe('从零搭建个人 AI 知识库与飞书多维表格自动化工作流完整实战指南');
  });

  it('cleanTitleNoise 与 truncateNaturally 边界行为正确', () => {
    expect(cleanTitleNoise('🧵 1/5 **AI 工具合集** https://a.co #ai')).toBe('AI 工具合集');
    expect(truncateNaturally('短标题', 26)).toBe('短标题');
  });
});
