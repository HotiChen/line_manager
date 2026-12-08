// Flex 樣板庫：「新增 Bubble／選擇樣板」視窗用。
// 每張都是一個 bubble（LINE 規格），文字、網址都是範例，加進去後在編輯器改成自己的。
// 圖片網址要是 https 且客人手機打得開；範例用示意圖，記得換成自己的。

const PHOTO = "https://live.staticflickr.com/65535/49638824982_19b955697d_c.jpg";
const ACCENT = "#8B5E3C";
const SOFT = "#FFF8EE";
const GRAY = "#8A8A8A";

const text = (t, o = {}) => ({ type: "text", text: t, wrap: true, ...o });
const sep = (o = {}) => ({ type: "separator", margin: "md", ...o });
const uri = (label, u) => ({ type: "uri", label, uri: u });
const button = (label, u, style = "link", o = {}) => ({ type: "button", style, height: "sm", action: uri(label, u), ...o });
const vbox = (contents, o = {}) => ({ type: "box", layout: "vertical", contents, ...o });
const hbox = (contents, o = {}) => ({ type: "box", layout: "horizontal", contents, ...o });
/** 左標籤、右內容的一列（價目、資訊都用） */
const row = (label, value, o = {}) => hbox([
  text(label, { size: "sm", color: GRAY, flex: 2 }),
  text(value, { size: "sm", color: "#333333", flex: 5, ...o }),
], { margin: "sm", spacing: "sm" });

/** 1. 品牌介紹（原本的「熱茶」範例） */
const brandIntro = {
  type: "bubble",
  hero: {
    type: "image",
    url: "https://live.staticflickr.com/65535/49638824982_19b955697d_c.jpg",
    size: "full",
    aspectRatio: "20:13",
    aspectMode: "cover"
  },
  body: {
    type: "box",
    layout: "vertical",
    spacing: "none",
    contents: [
      {
        type: "box",
        layout: "baseline",
        spacing: "none",
        contents: [
          {
            type: "text",
            text: "熱茶",
            size: "xl",
            gravity: "center",
            weight: "bold",
            wrap: true
          },
          {
            type: "text",
            text: "熱茶攝影  品禔設計室",
            flex: 2
          }
        ]
      },
      {
        type: "box",
        layout: "vertical",
        contents: [
          {
            type: "box",
            layout: "baseline",
            spacing: "none",
            contents: [
              {
                type: "text",
                text: "項目",
                flex: 1,
                size: "lg",
                color: "#AAAAAA"
              },
              {
                type: "text",
                text: "婚禮、婚紗、孕、親子、活動、形象拍攝、商品",
                flex: 4,
                size: "sm",
                color: "#666666",
                wrap: true
              }
            ]
          }
        ]
      }
    ]
  },
  footer: {
    type: "box",
    layout: "vertical",
    spacing: "none",
    contents: [
      {
        type: "button",
        style: "link",
        height: "sm",
        action: {
          type: "uri",
          label: "熱茶官方網站",
          uri: "https://imhoti.tw"
        }
      },
      {
        type: "box",
        layout: "horizontal",
        spacing: "none",
        contents: [
          {
            type: "button",
            style: "link",
            action: {
              type: "uri",
              label: "FB 粉絲團",
              uri: "https://www.facebook.com/HotTeaPhoto/"
            }
          },
          {
            type: "button",
            style: "link",
            action: {
              type: "uri",
              label: "Instagram",
              uri: "https://www.instagram.com/hoti_photography/"
            }
          }
        ]
      },
      {
        type: "box",
        layout: "horizontal",
        contents: [
          {
            type: "button",
            style: "link",
            action: {
              type: "uri",
              label: "分享熱茶",
              uri: "https://liff.line.me/1655037190-wll0NQ5Y?id=Uc2a2f40672566599e9245e3d0d45281b"
            }
          },
          {
            type: "button",
            style: "link",
            action: {
              type: "uri",
              label: "加入熱茶",
              uri: "https://line.me/ti/p/XUa2jilMmp"
            }
          }
        ]
      }
    ],
    flex: 0
  }
};

/** 2. 商品卡 */
const productCard = {
  type: "bubble",
  hero: { type: "image", url: PHOTO, size: "full", aspectRatio: "20:13", aspectMode: "cover" },
  body: vbox([
    text("商品名稱", { weight: "bold", size: "xl" }),
    text("一句話說明這個商品適合誰、特色是什麼", { size: "sm", color: GRAY, margin: "sm" }),
    hbox([
      text("$980", { size: "xl", weight: "bold", color: ACCENT, flex: 0 }),
      text("原價 $1,280", { size: "xs", color: GRAY, decoration: "line-through", gravity: "bottom", margin: "md" }),
    ], { margin: "lg" }),
  ]),
  footer: vbox([button("了解詳情", "https://example.com", "primary", { color: ACCENT })], { paddingAll: "14px" }),
};

/** 3. 作品集封面：大圖＋標題，一顆按鈕看作品 */
const portfolioCover = {
  type: "bubble",
  size: "mega",
  hero: { type: "image", url: PHOTO, size: "full", aspectRatio: "4:5", aspectMode: "cover" },
  body: vbox([
    text("PORTFOLIO", { size: "xs", color: ACCENT, weight: "bold" }),
    text("婚禮紀實作品集", { size: "xl", weight: "bold", margin: "sm" }),
    text("2026 春季｜戶外證婚・自然光", { size: "sm", color: GRAY, margin: "sm" }),
  ], { paddingAll: "20px" }),
  footer: vbox([button("看完整作品", "https://example.com/portfolio", "primary", { color: ACCENT })], { paddingAll: "14px", paddingTop: "0px" }),
};

/** 4. 價目表：項目＋價格列，底下預約 */
const priceList = {
  type: "bubble",
  header: vbox([
    text("拍攝方案", { size: "xl", weight: "bold", color: "#FFFFFF" }),
    text("以下為基本價，實際依場次報價", { size: "xs", color: "#FFFFFFCC", margin: "sm" }),
  ], { backgroundColor: ACCENT, paddingAll: "18px" }),
  body: vbox([
    row("形象照", "$3,800 起｜1 小時・精修 5 張"),
    sep(),
    row("親子寫真", "$5,800 起｜1.5 小時・精修 10 張"),
    sep(),
    row("婚紗拍攝", "$28,000 起｜半日・精修 30 張"),
    sep(),
    row("婚禮紀錄", "$18,000 起｜半天・全數提供"),
    text("※ 加選精修一張 $200", { size: "xs", color: GRAY, margin: "lg" }),
  ]),
  footer: vbox([button("預約諮詢", "https://example.com/booking", "primary", { color: ACCENT })], { paddingAll: "14px" }),
};

/** 5. 檔期公告：日期方塊＋說明＋報名 */
const eventNotice = {
  type: "bubble",
  body: vbox([
    hbox([
      vbox([
        text("12", { size: "3xl", weight: "bold", color: "#FFFFFF", align: "center" }),
        text("DEC", { size: "xs", color: "#FFFFFFCC", align: "center" }),
      ], { backgroundColor: ACCENT, cornerRadius: "10px", paddingAll: "10px", width: "64px", flex: 0 }),
      vbox([
        text("聖誕親子攝影日", { size: "lg", weight: "bold" }),
        text("限量 8 組｜每組 30 分鐘", { size: "sm", color: GRAY, margin: "sm" }),
      ], { margin: "lg", justifyContent: "center" }),
    ]),
    sep({ margin: "lg" }),
    row("時間", "12/12（六）10:00–17:00"),
    row("地點", "品提攝影棚（台北市）"),
    row("費用", "$2,980 含精修 5 張"),
  ]),
  footer: vbox([
    button("立即報名", "https://example.com/event", "primary", { color: ACCENT }),
    button("詢問檔期", "https://example.com/contact"),
  ], { spacing: "sm", paddingAll: "14px" }),
};

/** 6. 客戶見證：星等＋引言＋署名 */
const testimonial = {
  type: "bubble",
  styles: { body: { backgroundColor: SOFT } },
  body: vbox([
    text("“", { size: "4xl", color: ACCENT, weight: "bold", flex: 0 }),
    text("攝影師很會帶氣氛，拍完才發現自己笑得這麼自然。照片也交得很快，家人都超喜歡！", { size: "md", color: "#333333", margin: "none" }),
    text("★★★★★", { size: "lg", color: "#F5A623", margin: "lg" }),
    sep({ margin: "lg" }),
    hbox([
      text("Amy & Jason", { size: "sm", weight: "bold", flex: 0 }),
      text("婚禮紀錄", { size: "sm", color: GRAY, align: "end" }),
    ], { margin: "lg" }),
  ], { paddingAll: "20px" }),
  footer: vbox([button("看更多客戶回饋", "https://example.com/reviews")], { backgroundColor: SOFT }),
};

/** 7. 拍攝流程：三步驟編號 */
const shootingSteps = {
  type: "bubble",
  header: vbox([text("拍攝流程", { size: "xl", weight: "bold" })], { paddingBottom: "0px" }),
  body: vbox(
    [
      ["1", "線上諮詢", "聊需求、風格、預算，確認檔期"],
      ["2", "拍攝當天", "準時到場，攝影師帶你拍得自然"],
      ["3", "挑片・交件", "線上挑片，精修後約 14 天交件"],
    ].map(([n, title, desc]) => hbox([
      vbox([text(n, { color: "#FFFFFF", weight: "bold", align: "center", gravity: "center" })],
        { backgroundColor: ACCENT, cornerRadius: "20px", width: "28px", height: "28px", justifyContent: "center", flex: 0 }),
      vbox([
        text(title, { weight: "bold", size: "md" }),
        text(desc, { size: "sm", color: GRAY, margin: "xs" }),
      ], { margin: "md" }),
    ], { margin: "lg" })),
    { paddingAll: "20px" },
  ),
  footer: vbox([button("開始預約", "https://example.com/booking", "primary", { color: ACCENT })], { paddingAll: "14px" }),
};

/** 8. 聯絡資訊：營業時間、地址、三顆按鈕 */
const contactInfo = {
  type: "bubble",
  body: vbox([
    text("聯絡我們", { size: "xl", weight: "bold" }),
    text("品提攝影工作室", { size: "sm", color: GRAY, margin: "sm" }),
    sep({ margin: "lg" }),
    row("營業", "週二至週日 10:00–19:00（週一公休）"),
    row("地址", "台北市中正區範例路 1 號 2 樓"),
    row("電話", "02-1234-5678"),
  ]),
  footer: vbox([
    hbox([
      button("撥電話", "tel:0212345678"),
      button("看地圖", "https://maps.google.com/?q=Taipei"),
    ]),
    button("LINE 詢問", "https://line.me/R/", "primary", { color: ACCENT }),
  ], { spacing: "sm", paddingAll: "14px" }),
};

/** 樣板清單（依序顯示；name 是選單上的名稱） */
export const templateList = [
  { key: "hello", name: "品牌介紹", bubble: brandIntro },
  { key: "product", name: "商品卡", bubble: productCard },
  { key: "portfolio", name: "作品集封面", bubble: portfolioCover },
  { key: "priceList", name: "價目表", bubble: priceList },
  { key: "eventNotice", name: "檔期公告", bubble: eventNotice },
  { key: "testimonial", name: "客戶見證", bubble: testimonial },
  { key: "steps", name: "拍攝流程", bubble: shootingSteps },
  { key: "contact", name: "聯絡資訊", bubble: contactInfo },
];

export const systemTemplates = {
  ...Object.fromEntries(templateList.map(t => [t.key, t.bubble])),
  // 舊程式還會讀：整排範例（品牌介紹＋商品卡）
  sampleTemplate: { type: "carousel", contents: [brandIntro, productCard] },
};
