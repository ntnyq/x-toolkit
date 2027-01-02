# AI reply assistant

Write in your own language and preview a natural reply in the language of the post.

Open **Settings → AI reply assistant**. Add an OpenAI-compatible endpoint or choose Anthropic, Gemini or Azure OpenAI. Enter the API root, choose key storage and fetch models or add a model ID manually. Enable the assistant, save and grant access to the selected host. Reload X for original post metadata. For local Ollama or LM Studio, start the server first. Connection and generation tests contact the provider and save settings.

If settings or credentials fail to load, choose **Retry**. Saving stays disabled until both have loaded. Wait for saving to finish before editing or reloading the settings.

If another tab saves AI settings, reload the settings before editing again. This prevents an older page from restoring deleted credentials. Streaming and non-streaming responses, model lists and error details are limited to 4 MiB each.

Under **Reply preferences**, choose an account first. Expand **Language and style** to adjust wording, **Generation** to select context and the number of replies, **Shortcuts and template** to preview the prompt, or **Privacy and usage** to manage confirmations and usage history. Save your changes at the bottom.

If Ollama returns 403, check authentication and add the exact extension origin shown in the error to `OLLAMA_ORIGINS`. Restart Ollama, then test generation. A successful model listing alone does not test generation. For local Qwen3 models using an OpenAI-compatible endpoint, the assistant sends `reasoning_effort: "none"` by default to reserve output tokens for replies. You can override this in the provider’s JSON parameters.

The default output limit is 512 tokens. For longer translations or several candidates, increase it in provider settings (for example, to 2048) and check the model’s limits and cost before retrying.

In a reply, quote or new post, type a draft or select part of it. Press **Alt + Enter** (Option on Mac). Click ▾ to open reply preferences and change the model, language, profile, style or candidate count (1–3). Review the request and confirm the destination on first use. Adjustments are local to this editor unless saved as defaults. You can set defaults by X handle, customize templates and list glossary rules one per line.

If you edit the draft during generation, the result stays in preview. Choose **Replace**, then **Confirm replacement** to overwrite those edits. Restore brings back the text from immediately before replacement. If the text around a selection changes, select it again and regenerate. Clearing the draft resets temporary preferences and history.

The target follows the direct post, then available parents, then English by default. Override it or keep the input language. Context defaults to the direct post. Choose input only, up to two visible ancestors or individual posts. Custom context lets you select visible posts in the same conversation. Quotes are optional. Translation and summary are separate actions using the post or up to 40 additional loaded conversation posts. They omit your draft. Review the preview before generating.

Expand **Conversation** to choose posts for the summary. The count excludes the current post. The extension matches posts by conversation ID or loaded reply links and lists them in chronological order. Unchecking a post removes its text from the **Request preview**.

Review explanations and versions. In the focused candidate list, use ↑/↓ and Enter. Alt + Shift + Enter regenerates. Esc cancels or closes. Copy if replacement fails. Quick mode replaces an unchanged draft for a single candidate. Restore the original before closing the editor. Check the length in X and publish manually. Direct messages are excluded.

[Post action bar](./downloads.md#post-actions) · With the assistant enabled, **AI translation** and **AI summary** open the corresponding preview. Nothing is sent until you request generation.

Open a post’s menu to translate it or summarize the conversation without opening a reply. Select the posts to include before generating. In settings, customize shortcuts, favorite languages, regional variants and glossary entries. Each term can have a fixed translation, a preferred translation or retain its spelling. The preview estimates [X’s weighted character count](https://docs.x.com/fundamentals/counting-characters) for the whole draft, including text outside a selection. Overlong results stay in preview.

Off by default. Explicit requests send selected text, writing preferences and configured authentication directly to your provider. Remote endpoints require HTTPS. HTTP is allowed only on loopback. Extension storage keeps preferences, recent language choices and aggregate usage locally. Session keys expire when the browser session ends. Persistent keys are readable on this device. Delete a provider and save to clear its credentials. If old session credentials remain after saving, reopen AI settings or save again to retry cleanup. Connection tests leave the cleanup warning visible. Drafts and results stay in editor memory. Provider retention and pricing depend on your agreement. You can require confirmation before each generation, disable local usage tracking by model, and clear usage and recent languages.
