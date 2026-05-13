# Danbooru Downloader

從 Danbooru 下載圖片，依作者分類資料夾。不需要帳號。

## 安裝

```bash
pip3 install requests streamlit
```

## 啟動（每次使用）

```bash
python3 -m streamlit run app.py --server.headless=true
```

啟動後在瀏覽器開啟 http://localhost:8501

## 使用方式

1. 貼入 Danbooru 網址或直接輸入 tag
   - 例如：`https://danbooru.donmai.us/posts?tags=x4824`
   - 或直接輸入：`x4824`
2. 點 **Analyze** 查看共幾頁幾張
3. 選擇圖片尺寸：
   - **Large**：約 1000px，幾乎所有圖都能下載
   - **Original**：原始畫質，極少數需帳號，自動 fallback 到 Large
4. 選擇下載頁數範圍（All 或自訂）
5. 點 **Download** 開始下載

## 下載位置

```
downloads/
  {作者名}/
    12345.jpg
    12346.jpg
  unknown_artist/
    ...
```

預設存在專案目錄的 `downloads/` 資料夾，可在介面修改。

## 純指令（不開瀏覽器）

```bash
# 下載 x4824 的所有圖（大圖）
python3 downloader.py "x4824"

# 下載原始圖
python3 downloader.py "x4824" -s original

# 指定最多 3 頁，存到自訂路徑
python3 downloader.py "x4824" -p 3 -o ~/Pictures/danbooru
```
