/**
 * 黑坑上岸记 — 微信群战报海报 Canvas 2D 绘制引擎
 * 支持：1) 赛季排行榜 & 荣誉勋章海报  2) 单场黑坑战报海报
 */

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function renderToTempFile(pageCtx, canvasId, width, height, drawFn) {
  return new Promise((resolve, reject) => {
    const query = pageCtx.createSelectorQuery();
    query
      .select(`#${canvasId}`)
      .fields({ node: true, size: true })
      .exec(res => {
        const node = res && res[0] && res[0].node;
        if (!node) {
          reject(new Error('未找到海报画布节点'));
          return;
        }
        const dpr = 2;
        node.width = width * dpr;
        node.height = height * dpr;
        const ctx = node.getContext('2d');
        ctx.scale(dpr, dpr);

        drawFn(ctx, width, height);

        wx.canvasToTempFilePath({
          canvas: node,
          width,
          height,
          destWidth: width * dpr,
          destHeight: height * dpr,
          fileType: 'png',
          success: out => resolve(out.tempFilePath),
          fail: reject
        });
      });
  });
}

function drawLeaderboardPoster(pageCtx, canvasId, { seasonName, matchCount, totalWeight, totalFishCount, standings = [], awards = [] }) {
  const width = 375;
  const rowH = 66;
  const awardsH = awards.length > 0 ? 110 : 0;
  const height = 210 + standings.length * rowH + awardsH + 64;

  return renderToTempFile(pageCtx, canvasId, width, height, (ctx, w, h) => {
    // 背景
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#1e3a8a');
    bgGrad.addColorStop(0.28, '#2563eb');
    bgGrad.addColorStop(0.32, '#f4f6fa');
    bgGrad.addColorStop(1, '#f4f6fa');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 顶部标题区
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = '12px sans-serif';
    ctx.fillText(`黑坑上岸记 · ${seasonName}`, 24, 38);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('云医竞钓大师积分榜', 24, 70);

    // 概览数据胶囊
    roundRect(ctx, 20, 90, w - 40, 62, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();

    const stats = [
      { v: `${matchCount}场`, l: '总场次' },
      { v: `${totalWeight}斤`, l: '总重量' },
      { v: `${totalFishCount}尾`, l: '总尾数' },
      { v: `${standings.length}人`, l: '参赛大师' }
    ];
    const colW = (w - 40) / 4;
    stats.forEach((s, i) => {
      const cx = 20 + colW * i + colW / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(s.v, cx, 118);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.font = '11px sans-serif';
      ctx.fillText(s.l, cx, 138);
    });
    ctx.textAlign = 'left';

    // 排行榜主卡
    let curY = 172;
    roundRect(ctx, 18, curY, w - 36, standings.length * rowH + 16, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    standings.forEach((p, idx) => {
      const y = curY + 12 + idx * rowH;
      if (idx > 0) {
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(32, y - 4);
        ctx.lineTo(w - 32, y - 4);
        ctx.stroke();
      }

      // 排名圆章
      const rankColors = ['#f59e0b', '#94a3b8', '#ea580c'];
      ctx.beginPath();
      ctx.arc(42, y + 26, 12, 0, Math.PI * 2);
      ctx.fillStyle = idx < 3 ? rankColors[idx] : '#f1f5f9';
      ctx.fill();
      ctx.fillStyle = idx < 3 ? '#ffffff' : '#64748b';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(idx + 1), 42, y + 30);
      ctx.textAlign = 'left';

      // 选手名 & 段位
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(p.name, 64, y + 22);

      ctx.fillStyle = '#2563eb';
      ctx.font = '11px sans-serif';
      ctx.fillText(p.tierShort || '', 126, y + 22);

      // 生涯总重/尾数/盈亏
      const profitVal = Number(p.totalProfit) || 0;
      const profitStr = profitVal >= 0 ? `+¥${profitVal}` : `-¥${Math.abs(profitVal)}`;
      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.fillText(
        `${p.totalWeight || 0}斤 · ${p.totalFishCount || 0}尾 · 出勤${p.matchCount || 0}次 · 盈亏${profitStr}`,
        64,
        y + 44
      );

      // 右侧积分
      ctx.textAlign = 'right';
      ctx.fillStyle = '#2563eb';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(`${p.seasonPoints}`, w - 34, y + 28);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10px sans-serif';
      ctx.fillText('赛季积分', w - 34, y + 44);
      ctx.textAlign = 'left';
    });

    curY += standings.length * rowH + 30;

    // 趣味荣誉勋章区
    if (awards.length > 0) {
      roundRect(ctx, 18, curY, w - 36, 94, 16);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText('本季趣味荣誉勋章', 32, curY + 24);

      const topAwards = awards.slice(0, 3);
      const awW = (w - 64) / topAwards.length;
      topAwards.forEach((a, i) => {
        const ax = 28 + i * awW;
        roundRect(ctx, ax + 4, curY + 36, awW - 8, 46, 10);
        ctx.fillStyle = '#eff6ff';
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(a.title, ax + awW / 2, curY + 55);
        ctx.fillStyle = '#334155';
        ctx.font = '11px sans-serif';
        ctx.fillText(a.playerName, ax + awW / 2, curY + 73);
      });
      ctx.textAlign = 'left';
      curY += 108;
    }

    // 底部落款
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px sans-serif';
    ctx.fillText('黑坑上岸记 · 斩马逆袭还是大师卫冕？水畔见真章！', w / 2, h - 22);
    ctx.textAlign = 'left';
  });
}

function drawMatchPoster(pageCtx, canvasId, match) {
  const entries = match.entries || [];
  const width = 375;
  const rowH = 58;
  const height = 180 + entries.length * rowH + 64;

  return renderToTempFile(pageCtx, canvasId, width, height, (ctx, w, h) => {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#0f172a');
    bgGrad.addColorStop(0.28, '#1d4ed8');
    bgGrad.addColorStop(0.32, '#f4f6fa');
    bgGrad.addColorStop(1, '#f4f6fa');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = '12px sans-serif';
    ctx.fillText(`黑坑上岸记 · 单场战报`, 24, 38);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(match.pondName || '黑坑钓场', 24, 68);

    const isMixed = Boolean(match.isMixedDuration || entries.some(e => e.rankedByHourly));
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '12px sans-serif';
    ctx.fillText(`${match.matchDate || ''}  ·  ${match.packageName || '标准场'}${isMixed ? ' · 按时均重排名' : ''}`, 24, 94);

    const cardY = 120;
    roundRect(ctx, 18, cardY, w - 36, entries.length * rowH + 24, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    entries.forEach((e, idx) => {
      const y = cardY + 16 + idx * rowH;
      if (idx > 0) {
        ctx.strokeStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(32, y - 4);
        ctx.lineTo(w - 32, y - 4);
        ctx.stroke();
      }

      ctx.fillStyle = '#2563eb';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`#${e.rank || idx + 1}`, 32, y + 24);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(e.name, 66, y + 24);

      const tags = [];
      if (e.shangAnPoints > 0) tags.push(`上岸+${e.shangAnPoints}`);
      if (e.zhanMaPoints > 0) tags.push(`斩马+${e.zhanMaPoints}`);
      const fishStr = e.fishCount ? `/${e.fishCount}尾` : '';
      const hourlyStr = isMixed && e.weightPerHour !== undefined ? ` · ${e.weightPerHour}斤/时(${e.durationHours || 4}h)` : '';
      const profitVal = Number(e.profit) || 0;
      const profitStr = e.fee ? ` · ${profitVal >= 0 ? '+¥' + profitVal : '-¥' + Math.abs(profitVal)}` : '';

      ctx.fillStyle = '#64748b';
      ctx.font = '11px sans-serif';
      ctx.fillText(`${e.weight}斤${fishStr}${hourlyStr}${profitStr}${tags.length ? '  [' + tags.join(' ') + ']' : ''}`, 66, y + 44);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#2563eb';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`+${e.totalPoints}分`, w - 32, y + 32);
      ctx.textAlign = 'left';
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px sans-serif';
    ctx.fillText('黑坑上岸记 · 云医竞钓大师积分赛', w / 2, h - 22);
    ctx.textAlign = 'left';
  });
}

function savePosterToAlbum(filePath) {
  return new Promise((resolve, reject) => {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: '海报已保存到相册，快去发群！', icon: 'none', duration: 2500 });
        resolve(true);
      },
      fail: err => {
        if (err && String(err.errMsg || '').includes('auth deny')) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置中开启「保存到相册」权限后再保存战报海报。',
            success: res => {
              if (res.confirm) wx.openSetting();
            }
          });
        } else {
          wx.showToast({ title: '保存取消或失败', icon: 'none' });
        }
        reject(err);
      }
    });
  });
}

module.exports = {
  drawLeaderboardPoster,
  drawMatchPoster,
  savePosterToAlbum
};
