# LANE RUSH

PC・スマホ（横画面）の両方で遊べる、**Phaser 3 + TypeScript + Vite** 製の 3 レーン横スクロール障害物レースゲームです。

## 特徴
- 固定 X 座標の自機を中心に、パララックス背景・距離フラッグ・障害物・ゴールラインがスクロール
- 3 レーン移動 + 障害物アクション（ハードルを `JUMP`、頭上バーを `SLIDE`、バリケードを上下移動で回避、加速帯でスピード UP）
- CPU 2 体との 1500m レース、リアルタイム順位・進捗バー・コンボ・ベストタイム保存（`localStorage`）
- 外部画像・音声アセット不要（Canvas テクスチャ生成 & Web Audio シンセ効果音）

## 操作方法

| 操作 | PC（キーボード） | スマホ（画面ボタン） |
| :--- | :--- | :--- |
| 上のレーンへ移動 | `↑` / `W` | 左上 `UP` |
| 下のレーンへ移動 | `↓` / `S` | 左下 `DOWN` |
| ジャンプ（ハードル回避） | `Space` / `→` / `J` | 右 `JUMP` |
| スライド（頭上バー回避） | `Shift` / `Z` / `X` / `K` | 右 `SLIDE` |
| 開始 / リトライ | `Enter` / `Space` / `R` | ボタンタップ |

## ローカル起動

```bash
npm install
npm run dev
```

本番ビルド：

```bash
npm run build
```

## デプロイ（GitHub Pages）

`main` ブランチへ push すると `.github/workflows/deploy-pages.yml` が自動実行され、GitHub Pages に公開されます。
