將自訂液晶螢幕動畫素材放入此資料夾（public/animations/），並在 manifest.json 中對應狀態名稱（idle / spin / reach / win / fever）即可自動載入播放！

支援 3 種格式：

1. 單張 GIF / WebP 動圖：
   "idle": { "type": "gif", "src": "/animations/idle.gif" }

2. PNG 序列幀動作表（Sprite Sheet）：
   "win": { "type": "spritesheet", "src": "/animations/win.png", "cols": 6, "rows": 6, "frames": 36, "fps": 24 }

3. 靜態 PNG / JPG 插畫自動動態化（Ken Burns / 呼吸縮放 / 集中線 / 震動）：
   "reach": { "type": "static", "src": "/animations/reach.jpg", "effect": "kenburns" }

範例 manifest.json：
{
  "states": {
    "idle": { "type": "gif", "src": "/animations/idle.gif" },
    "spin": { "type": "static", "src": "/animations/spin.png", "effect": "pulse" },
    "reach": { "type": "static", "src": "/animations/reach.jpg", "effect": "kenburns" },
    "win": { "type": "spritesheet", "src": "/animations/win.png", "cols": 6, "rows": 6, "frames": 36, "fps": 24 },
    "fever": { "type": "gif", "src": "/animations/fever.webp" }
  }
}

若未設定外部素材，系統會自動啟用內建高解析度 Canvas 日系霓虹動漫動畫（賽博招財貓、金元寶餃子神獸、火焰衝刺與台詞框），不會出現破圖或 404 錯誤。
