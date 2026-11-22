/** Derive the initial article title from a user prompt without sending title policy to a model. */
export function initialArticleTitle(topic: string, title?: string): string {
  if (title) return title;
  const normalizedTopic = topic.replace(/\s+/g, " ").trim();
  const quotedTitle = /[《「“「『]([^》」”』]{2,120})[》」”』]/.exec(normalizedTopic)?.[1]?.trim();
  if (quotedTitle) return quotedTitle;

  const commandPrefix = /^(?:(?:请\s*)?(?:帮我\s*)?|麻烦\s*)?(?:撰写|编写|创作|生成|起草|写作|写|制作)\s*(?:(?:一篇|一则|一份|一个)\s*|(?:关于|有关|围绕|以)\s*)/u;
  const startsWithInstruction = commandPrefix.test(normalizedTopic);
  const instructionFreeTopic = startsWithInstruction
    ? normalizedTopic
      .replace(commandPrefix, "")
      .replace(/^(?:关于|有关|围绕|以)\s*/u, "")
      .replace(/\s*(?:的)?(?:微信公众号|公众号|微信公号|微信|博客园|博客|知乎|掘金|CSDN)?(?:推文|文章|长文)\s*$/u, "")
      .trim()
    : normalizedTopic;
  if (instructionFreeTopic && instructionFreeTopic.length <= 120) return instructionFreeTopic;
  if (normalizedTopic.length <= 120) return normalizedTopic;
  const timestamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
  return `创作草稿-${timestamp}`;
}
