const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

/**
 * 称重/回鱼单或钓场购票页截图 AI 识图云函数
 * 支持在云函数环境变量中配置任意 OpenAI 兼容多模态视觉接口：
 *   VISION_API_URL   (例如 https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions)
 *   VISION_API_KEY   (你的 API Key)
 *   VISION_MODEL     (例如 qwen-vl-plus)
 * 未配置时友好降级，提示用户手动填写，不影响核心功能使用
 */
exports.main = async (event) => {
  const { fileID, mode = 'receipt' } = event;
  if (!fileID) return { ok: false, message: '缺少截图文件 fileID' };

  const apiUrl = process.env.VISION_API_URL;
  const apiKey = process.env.VISION_API_KEY;
  const model = process.env.VISION_MODEL || 'qwen-vl-plus';

  if (!apiUrl || !apiKey) {
    return {
      ok: false,
      notConfigured: true,
      message: 'AI 识图尚未配置 API Key，请在微信云开发控制台为 ocrReceipt 配置 VISION_API_URL 与 VISION_API_KEY 环境变量（当前可直接手动填写）'
    };
  }

  const tempRes = await cloud.getTempFileURL({ fileList: [fileID] });
  const imageUrl = tempRes.fileList?.[0]?.tempFileURL;
  if (!imageUrl) return { ok: false, message: '获取截图临时链接失败' };

  const prompt = mode === 'pond'
    ? '你是黑坑垂钓助手。请从这张钓场购票页截图中提取信息并仅返回严格 JSON：{"pondName":"","openHours":"","phone":"","fishTypes":[],"packages":[{"name":"","durationHours":5,"fee":120,"tiersText":"小于40斤/1元 | 40-100斤/2元 | 大于100斤/0元"}]}'
    : '你是黑坑垂钓记分助手。请从这张称重或回鱼单截图中提取信息并仅返回严格 JSON：{"pondName":"","date":"YYYY-MM-DD","weight":0,"fee":0,"returnAmount":0}';

  try {
    const resp = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: imageUrl } }
            ]
          }
        ],
        temperature: 0.1
      })
    });

    const json = await resp.json();
    const rawText = json.choices?.[0]?.message?.content || '';
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) {
      return { ok: false, message: '未能从截图中识别出结构化数据，请手动核对录入', rawText };
    }
    const parsed = JSON.parse(match[0]);
    return { ok: true, data: parsed };
  } catch (err) {
    return { ok: false, message: `AI 识图调用失败：${err.message}` };
  }
};
