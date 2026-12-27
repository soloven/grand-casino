將角色立繪 PNG 檔案放入此資料夾（public/cutins/），並在 manifest.json 中對應設定檔名即可自動疊加於「激熱 / 確定 Cut-in」橫幅！

範例 manifest.json：
{
  "cutins": {
    "gekiatsu": "/cutins/gekiatsu.png",
    "kakutei": "/cutins/kakutei.png",
    "fever": "/cutins/fever.png",
    "reversal": "/cutins/reversal.png"
  }
}

若未放置任何 PNG，系統會自動以高質感霓虹圖騰與光束 SVG 呈現，且不會產生任何 404 錯誤。
