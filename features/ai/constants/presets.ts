/**
 * Connection presets. Each entry can be instantiated more than once.
 */
export const PRESETS = [
  ['OpenAI', 'https://api.openai.com/v1'],
  ['DeepSeek', 'https://api.deepseek.com/v1'],
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['SiliconFlow', 'https://api.siliconflow.cn/v1'],
  ['Ollama', 'http://localhost:11434/v1'],
  ['LM Studio', 'http://localhost:1234/v1'],
  ['Anthropic', 'https://api.anthropic.com/v1'],
  ['Gemini', 'https://generativelanguage.googleapis.com/v1beta'],
  ['Azure OpenAI', 'https://RESOURCE.openai.azure.com/openai/v1'],
  ['Custom', ''],
] as const
