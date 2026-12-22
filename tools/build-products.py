#!/usr/bin/env python3
"""產生各國產品清單 public/products/<國碼>.json。改產品或價格：改這個檔再執行 python3 tools/build-products.py

價格規則：一律用「顧客原價」。官網每個產品有兩種規格，名稱結尾「-U」的是店主價（不要用），沒有 -U 的是顧客價；
有折扣時官網的 price 是折扣後價格，compare_at_price 才是原價。多種包裝時填最低的那個原價。
查價：https://<官網>/products/<handle>.json 的 variants[].title / price / compare_at_price
文案只用保養、維持、舒緩類說法，不寫治療或預防疾病。"""
import json, os
UPDATED = "2026-12-22"
CDN = {"hk": "https://cdn.shopify.com/s/files/1/0813/4239/8678/files/", "sg": "https://cdn.shopify.com/s/files/1/0658/9546/5054/files/",
       "my": "https://cdn.shopify.com/s/files/1/0745/3566/5819/files/", "id": "https://cdn.shopify.com/s/files/1/1000/9804/8283/files/"}

# 產品類型：(包裝外形, 需求權重, 中文介紹, 英文介紹, 中文重點, 英文重點)
T = {
 "mag": ("bottle", dict(sleep=3, muscle=3, stress=1.5, joint=1, exercise=1), "以鎂為主的日常補充，適合想好好放鬆的人。", "A daily magnesium supplement for people who want to unwind.",
   ["鎂有助維持肌肉與神經的正常功能", "適合安排在晚間放鬆時段", "鎂也參與骨骼的日常維護"], ["Magnesium supports normal muscle and nerve function", "Fits easily into an evening wind-down", "Also part of everyday bone maintenance"]),
 "magspray": ("bottle", dict(muscle=3.4, exercise=1.6, stress=1.4, sleep=1.4), "含氯化鎂與植物萃取的外用噴霧，活動後舒緩身體。", "A topical spray with magnesium chloride and botanicals to soothe the body after activity.",
   ["活動後噴在緊繃部位，輕輕按摩", "氯化鎂搭配植物萃取", "外用型，睡前放鬆也適合"], ["Spray and massage onto tense areas after activity", "Magnesium chloride with botanical extracts", "Topical, and pleasant before bed too"]),
 "riserest": ("box", dict(sleep=2.6, energy=2, joint=.5, muscle=1), "維生素 D+K2 搭配鎂，白天與夜晚各有安排的組合。", "Vitamin D with K2 for the day and magnesium for the evening, in one set.",
   ["白天補充維生素 D 與 K2", "晚間補充鎂，幫助放鬆", "建立規律的日夜節奏"], ["Vitamin D and K2 for daytime", "Magnesium for an evening wind-down", "Helps build a steady day-and-night routine"]),
 "creatine": ("sachet", dict(energy=2.5, exercise=2.5, focus=2), "肌酸搭配牛磺酸，運動與專注的每日支援。", "Creatine with taurine for daily support during training and focused work.",
   ["肌酸：支援肌力與運動表現", "牛磺酸：陪伴需要專注的時刻", "條包裝，方便攜帶"], ["Creatine supports strength and training", "Taurine for moments that call for focus", "Easy-to-carry stick packs"]),
 "colostrum": ("jar", dict(immune=3, focus=2.6, energy=1, digest=.8), "牛初乳與猴頭菇的組合，照顧保護力與思緒。", "Colostrum with lion's mane for everyday defences and clear thinking.",
   ["牛初乳：維持日常保護力", "猴頭菇：思緒保健", "沖泡即可，容易養成習慣"], ["Colostrum helps maintain everyday defences", "Lion's mane for cognitive wellness", "Just mix and drink"]),
 "cognitin": ("bottle", dict(focus=3.6, aging=.8), "為思緒與記憶設計的日常配方。", "A daily formula designed for thinking and memory.",
   ["含乙醯左旋肉鹼與銀杏", "思緒保健、維持專注", "適合常用腦的人"], ["With acetyl L-carnitine and ginkgo biloba", "Supports everyday focus", "For people who think hard all day"]),
 "immune": ("bottle", dict(immune=3), "靈芝、紫錐菊、維生素 C 與鋅的日常配方。", "A daily formula with reishi, echinacea, vitamin C and zinc.",
   ["靈芝與紫錐菊", "維生素 C 及鋅", "維持日常保護力"], ["Reishi and echinacea", "Vitamin C and zinc", "Helps maintain everyday defences"]),
 "vitc": ("bottle", dict(immune=2.6, diet=1, skin=.8), "日常維生素 C 補充，具抗氧化作用。", "Everyday vitamin C with antioxidant benefits.",
   ["抗氧化", "促進膠原蛋白形成", "維持日常保護力"], ["Antioxidant", "Supports normal collagen formation", "Helps maintain everyday defences"]),
 "vitcbeta": ("bottle", dict(immune=2.8, eye=1.8, diet=1, skin=1), "維生素 C 搭配 β-胡蘿蔔素。", "Vitamin C with beta-carotene.",
   ["維生素 C：抗氧化、促進膠原蛋白形成", "β-胡蘿蔔素：體內可轉換成維生素 A", "維生素 A 有助維持正常視覺"], ["Vitamin C: antioxidant and supports collagen formation", "Beta-carotene is converted to vitamin A in the body", "Vitamin A helps maintain normal vision"]),
 "burst": ("bottle", dict(immune=1.5, heart=1.7, skin=.7), "含山桑子、葡萄籽、葡萄皮、松樹皮萃取的咀嚼型 OPC。", "Chewable OPCs from bilberry, grape seed, grape skin and pine bark extracts.",
   ["葡萄籽、松樹皮等植物萃取", "抗氧化，維持循環健康", "單顆包裝，外出方便"], ["Grape seed, pine bark and other plant extracts", "Antioxidants that help maintain healthy circulation", "Individually wrapped for days out"]),
 "opc": ("bottle", dict(heart=3, immune=1.6, skin=1.4, aging=1.5), "結合山桑子、葡萄籽、葡萄皮與松樹皮萃取的經典配方。", "The classic blend of bilberry, grape seed, grape skin and pine bark extracts.",
   ["OPC 原花青素：抗氧化", "維持循環健康", "維護肌膚的日常光采"], ["OPCs with antioxidant benefits", "Helps maintain healthy circulation", "Supports everyday skin radiance"]),
 "vision": ("bottle", dict(eye=3.6), "以葉黃素為主的眼睛保健配方。", "An eye-care formula built around lutein.",
   ["葉黃素與玉米黃素", "適合每天長時間看螢幕的人", "眼睛的日常營養補給"], ["Lutein and zeaxanthin", "For people with long screen days", "Everyday nutrition for your eyes"]),
 "asta": ("bottle", dict(eye=3, skin=.8, heart=.8), "天然蝦紅素，抗氧化的日常補充。", "Natural astaxanthin, a daily antioxidant supplement.",
   ["蝦紅素：抗氧化", "舒緩用眼後的疲勞感", "維護肌膚光采"], ["Astaxanthin is an antioxidant", "Eases that tired feeling after long screen time", "Supports skin radiance"]),
 "joint": ("bottle", dict(joint=3.8), "葡萄糖胺、松樹皮萃取與玻尿酸的關節保養配方。", "A joint-care formula with glucosamine, pine bark extract and hyaluronic acid.",
   ["葡萄糖胺：關節日常保養", "含碧蘿芷松樹皮萃取", "維持靈活行動力"], ["Glucosamine for everyday joint care", "With Pycnogenol pine bark extract", "Helps maintain easy movement"]),
 "bromelain": ("bottle", dict(joint=2.2, exercise=1.5, digest=1.6), "取自鳳梨的蛋白分解酵素。", "A protein-digesting enzyme from pineapple.",
   ["鳳梨酵素：幫助分解蛋白質", "適合運動後補充", "維持靈活行動力"], ["Bromelain helps break down protein", "A good fit after exercise", "Helps maintain easy movement"]),
 "curcumin": ("bottle", dict(joint=2.6, aging=1), "以薑黃素為主的日常保養。", "A daily supplement built around curcumin.",
   ["薑黃素：抗氧化", "陪伴日常活動", "每日一份，容易持續"], ["Curcumin is an antioxidant", "A companion for active days", "One serving a day, easy to keep up"]),
 "calcium": ("bottle", dict(joint=2.8, muscle=1.4, diet=.8, sleep=.9), "鈣搭配維生素 D3、鎂與維生素 C。", "Calcium with vitamin D3, magnesium and vitamin C.",
   ["鈣與維生素 D3：維護骨骼與牙齒", "鎂有助肌肉與神經的正常功能", "等滲沖飲，溫和好吸收"], ["Calcium and vitamin D3 for bones and teeth", "Magnesium supports normal muscle and nerve function", "A gentle isotonic-style drink"]),
 "dk2": ("bottle", dict(joint=2.3, immune=1.6, energy=.4), "維生素 D 搭配 K2，照顧骨骼與日常保護力。", "Vitamin D with K2 for bones and everyday defences.",
   ["維生素 D：幫助鈣的吸收", "維生素 K：維護骨骼健康", "適合較少曬太陽的人"], ["Vitamin D helps the body absorb calcium", "Vitamin K helps maintain healthy bones", "For people who see little sun"]),
 "fish": ("bottle", dict(heart=2.9, joint=1.5, eye=1.2, focus=1.3, diet=1), "含 EPA、DHA 與維生素 E 的魚油。", "Fish oil with EPA, DHA and vitamin E.",
   ["EPA：維持循環順暢", "DHA：眼睛與腦部的重要營養", "維生素 E：抗氧化"], ["EPA helps maintain smooth circulation", "DHA is a key nutrient for eyes and brain", "Vitamin E is an antioxidant"]),
 "beauty": ("bottle", dict(skin=3.6), "由內而外的美妍配方，以 OPC 為基底。", "Beauty from within, built on OPC-3.",
   ["含生物素與維生素 C、E", "維生素 C：促進膠原蛋白形成", "照顧肌膚、頭髮與指甲"], ["With biotin and vitamins C and E", "Vitamin C supports normal collagen formation", "Care for skin, hair and nails"]),
 "nad": ("sachet", dict(aging=3, energy=1.6, skin=1.2), "為青春與活力設計的日常配方。", "A daily formula designed for healthy ageing and vitality.",
   ["菸鹼醯胺：參與能量代謝", "D-核糖搭配抗氧化成分", "維持青春活力"], ["Nicotinamide takes part in energy metabolism", "D-ribose with antioxidant ingredients", "Helps keep you feeling youthful"]),
 "resv": ("bottle", dict(aging=2.6, heart=1.6, skin=.8), "白藜蘆醇沖飲，抗氧化的日常保養。", "A resveratrol drink for everyday antioxidant care.",
   ["白藜蘆醇：抗氧化", "維持青春活力", "等滲沖飲，溫和好吸收"], ["Resveratrol is an antioxidant", "Helps maintain vitality", "A gentle isotonic drink"]),
 "greens": ("jar", dict(diet=3, digest=1, detox=1.9), "多種綠色蔬菜與藻類濃縮成一杯。", "A range of greens and algae in one glass.",
   ["小麥草、大麥草、苜蓿、螺旋藻、綠藻", "外食蔬菜吃不夠時的補充", "支援體內環保"], ["Wheatgrass, barley grass, alfalfa, spirulina, chlorella", "For days when you miss your vegetables", "Supports your inner balance"]),
 "enzyme": ("bottle", dict(digest=3.5, detox=.8), "多種消化酵素，陪伴每一餐。", "A mix of digestive enzymes for every meal.",
   ["澱粉、蛋白、纖維素、乳糖、脂肪酵素", "幫助食物分解與吸收", "適合外食與聚餐日"], ["Enzymes for starch, protein, fibre, lactose and fat", "Helps break down and absorb food", "Great for eating out and gatherings"]),
 "enzymep": ("bottle", dict(digest=3.7, detox=.9), "多種消化酵素再加益生菌。", "Digestive enzymes with added probiotics.",
   ["澱粉、蛋白、纖維素、乳糖、脂肪酵素", "含益生菌，維持消化道健康", "適合外食與聚餐日"], ["Enzymes for starch, protein, fibre, lactose and fat", "Probiotics help maintain digestive health", "Great for eating out and gatherings"]),
 "aloe": ("bottle", dict(digest=2.4, detox=2.4, skin=.6), "蘆薈飲，日常清爽保養。", "An aloe vera drink for light, everyday care.",
   ["全葉蘆薈", "維持消化道順暢", "每天一杯，支援體內環保"], ["Whole-leaf aloe vera", "Helps keep digestion comfortable", "One glass a day for inner balance"]),
 "aloep": ("sachet", dict(digest=2.2, detox=2.6, skin=.6), "蘆薈沖泡粉，單包裝好攜帶。", "Aloe vera powder in single-serve packets.",
   ["全葉蘆薈粉", "維持消化道順暢", "單包裝，外出方便"], ["Whole-leaf aloe powder", "Helps keep digestion comfortable", "Single-serve packets for days out"]),
 "bcomplex": ("bottle", dict(energy=3.2, stress=2.4, focus=1.2, sleep=.3), "維生素 B 群，忙碌生活的營養補給。", "B vitamins for busy days.",
   ["B 群參與能量代謝", "有助維持神經系統正常功能", "適合忙碌、外食的人"], ["B vitamins take part in energy metabolism", "Help maintain normal nervous system function", "For busy people who often eat out"]),
 "multi": ("bottle", dict(diet=3.2, energy=1.4, immune=1), "一次補足多種維生素與礦物質。", "A broad range of vitamins and minerals in one serving.",
   ["補足日常飲食的缺口", "維持精神與活力", "適合外食族"], ["Fills everyday nutritional gaps", "Helps maintain energy", "Great if you often eat out"]),
 "multi50": ("bottle", dict(diet=2.8, aging=2.2, energy=1), "為 50 歲以上設計的綜合維生素。", "A multivitamin designed for people aged 50 and over.",
   ["熟齡階段的營養補給", "維持精神與活力", "等滲沖飲，溫和好吸收"], ["Nutrition for your fifties and beyond", "Helps maintain energy", "A gentle isotonic drink"]),
 "daily": ("sachet", dict(diet=2.9, energy=2, heart=1.2, aging=1), "把每日基本營養放進一小包。", "Your daily basics in one packet.",
   ["OPC-3、綜合維生素、B 群與鈣", "一天一包，不用自己搭配", "出門、出差都方便"], ["OPC-3, multivitamin, B-complex and calcium", "One packet a day, no mixing and matching", "Handy for work and travel"]),
 "dailykit": ("box", dict(diet=3.1, energy=2.2, heart=1.5, aging=1), "每日基本營養一次備齊的組合。", "A set that covers your daily nutrition basics.",
   ["四款基本營養一次搭配好", "維持精神與活力", "適合想從基礎開始的人"], ["Four nutrition basics, matched for you", "Helps maintain energy", "A good place to start"]),
 "wellkit": ("box", dict(diet=2.8, heart=2, energy=2, focus=1), "綜合維生素、B 群與魚油的三件組合。", "A set of multivitamin, B-complex and fish oil.",
   ["綜合維生素：補足日常缺口", "B 群：參與能量代謝", "魚油：EPA 與 DHA"], ["Multivitamin fills everyday gaps", "B-complex takes part in energy metabolism", "Fish oil with EPA and DHA"]),
 "core3": ("box", dict(aging=3.3, energy=2, heart=2), "三款明星營養品搭配成的組合。", "Three favourites combined in one set.",
   ["含 NAD 配方與 OPC-3", "照顧青春與活力", "維持循環健康"], ["Includes the NAD formula and OPC-3", "Care for vitality and healthy ageing", "Helps maintain healthy circulation"]),
 "agesmart": ("box", dict(focus=3.2, aging=3, diet=1.5), "50+ 綜合維生素搭配思緒保健配方。", "A 50+ multivitamin paired with a cognitive formula.",
   ["熟齡階段的營養補給", "思緒保健", "一次搭配好，每天跟著吃"], ["Nutrition for your fifties and beyond", "Cognitive wellness", "Matched for you, easy to follow"]),
 "coq10": ("bottle", dict(heart=3.1, energy=1.4, aging=1), "輔酵素 Q10，抗氧化的循環保養。", "Coenzyme Q10, an antioxidant for circulation care.",
   ["輔酵素 Q10：抗氧化", "參與能量生成", "維持循環健康"], ["Coenzyme Q10 is an antioxidant", "Takes part in energy production", "Helps maintain healthy circulation"]),
 "shake": ("jar", dict(weight=3, diet=1, exercise=1), "高蛋白、含膳食纖維的營養奶昔。", "A nutrition shake with protein and dietary fibre.",
   ["蛋白質與膳食纖維", "兩餐之間增加飽足感", "香草與巧克力兩種口味"], ["Protein and dietary fibre", "Keeps you satisfied between meals", "Vanilla and chocolate flavours"]),
 "gcore": ("bottle", dict(weight=3.3), "含 LeptiCore 與白腎豆的體態管理配方。", "A weight-management formula with LeptiCore and white kidney bean.",
   ["可溶性膳食纖維：增加飽足感", "含白腎豆萃取", "搭配均衡飲食與活動"], ["Soluble fibre helps you feel satisfied", "With white kidney bean extract", "Pair with a balanced diet and activity"]),
 "gtea": ("sachet", dict(weight=2.8, energy=.4), "紅茶與非洲芒果籽萃取的沖泡茶飲。", "A tea drink with black tea and African mango seed extract.",
   ["含非洲芒果籽與紅茶萃取", "兩餐之間的輕盈選擇", "條包沖泡，辦公室也方便"], ["African mango seed and black tea extracts", "A light choice between meals", "Stick packs, handy at the office"]),
 "jump": ("box", dict(weight=3.8, detox=1), "30 天體態管理的完整組合。", "A complete 30-day weight-management set.",
   ["營養品與奶昔一次備齊", "附指南，跟著做就好", "為短期目標設計"], ["Supplements and shakes in one box", "Comes with a guide to follow", "Designed around a short-term goal"]),
 "detoxkit": ("box", dict(detox=3.6, digest=2.5, weight=1.4), "膳食纖維與多款營養品組成的體內環保組合。", "Dietary fibre and supplements in one inner-balance set.",
   ["膳食纖維：維持消化道順暢", "搭配抗氧化營養", "一次備齊，不用自己搭配"], ["Dietary fibre keeps digestion moving", "Paired with antioxidant nutrition", "Everything in one set"]),
 "evergreen": ("bottle", dict(detox=2.7, aging=1.5, diet=1), "維生素、礦物質與草本的抗氧化膠囊。", "Antioxidant capsules with vitamins, minerals and herbs.",
   ["含奶薊、山桑子與銀杏", "維生素與礦物質", "抗氧化，支援體內環保"], ["With milk thistle, bilberry and ginkgo", "Vitamins and minerals", "Antioxidants for inner balance"]),
 "eaa": ("sachet", dict(exercise=3.3, weight=.8), "九種必需胺基酸沖飲，無添加糖。", "A drink mix with nine essential amino acids and no added sugar.",
   ["完整 9 種必需胺基酸", "每份 25 大卡", "運動後補充"], ["All 9 essential amino acids", "25 calories per serving", "For after your workout"]),
 "whey": ("jar", dict(exercise=3.5, weight=1), "分離乳清蛋白加肌酸。", "Whey protein isolate with creatine.",
   ["乳清蛋白：維持肌肉", "肌酸：支援肌力與運動表現", "運動後補充"], ["Whey protein helps maintain muscle", "Creatine supports strength and training", "For after your workout"]),
 "electro": ("sachet", dict(exercise=2.4, energy=1.3), "鈉、鉀、鎂電解質沖飲，無糖。", "A sugar-free electrolyte mix with sodium, potassium and magnesium.",
   ["補充流汗後的電解質", "無糖配方", "條包裝，運動時方便"], ["Replaces electrolytes after you sweat", "Sugar free", "Stick packs, easy for workouts"]),
 # 保養品（肌膚追問題）
 "cserum": ("dropper", dict(s_dull=4), "維他命 C 精華，煥亮膚色。", "A vitamin C serum to brighten skin.",
   ["維他命 C 與抗氧化成分", "明亮膚色、淡化暗沉", "撫平細紋的外觀"], ["Vitamin C with antioxidants", "Brightens dull-looking skin", "Softens the look of fine lines"]),
 "serumc": ("dropper", dict(s_dull=3.8, s_lines=2), "含亮膚、抗氧化與海洋萃取的濃縮精華。", "A concentrated serum with brighteners, antioxidants and sea extracts.",
   ["亮膚成分：提升光澤", "海洋萃取：滋潤肌膚", "撫平細紋的外觀"], ["Brighteners for a healthy glow", "Sea extracts nourish skin", "Softens the look of fine lines"]),
 "retinol": ("tube", dict(s_lines=4), "A 醇乳霜，照顧細紋與彈性。", "A retinol crème for fine lines and firmness.",
   ["A 醇：撫平細紋的外觀", "維持肌膚彈性", "建議晚上使用，白天做好防曬"], ["Retinol softens the look of fine lines", "Helps skin feel firm", "Best at night; wear sunscreen by day"]),
 "ghk": ("tube", dict(s_lines=3.7, s_dry=1), "藍銅胜肽精華，緊緻又保濕。", "A copper peptide serum that firms and hydrates.",
   ["藍銅胜肽 GHK-Cu", "肌膚看起來更緊緻", "舒緩並保濕"], ["GHK-Cu copper peptide", "Skin looks firmer", "Calms and hydrates"]),
 "rejuv": ("jar", dict(s_lines=4, s_dry=2), "豐潤修護乳霜，照顧細紋與乾燥。", "A rich crème for fine lines and dryness.",
   ["豐潤保濕", "撫平細紋的外觀", "晚間保養最後一步"], ["Rich hydration", "Softens the look of fine lines", "A good last step at night"]),
 "ha": ("dropper", dict(s_dry=4, s_lines=.8), "三種分子大小的玻尿酸保濕精華。", "A hydrating serum with three sizes of hyaluronic acid.",
   ["三重玻尿酸，層層保濕", "質地輕盈不黏膩", "乾燥細紋看起來更平滑"], ["Three-layer hyaluronic acid hydration", "Light, never sticky", "Smooths the look of dry lines"]),
 "elixir": ("dropper", dict(s_dry=4, s_dull=.8), "葵花籽、酪梨、葡萄籽與杏桃油調和的美容油。", "A facial oil with sunflower, avocado, grape seed and apricot oils.",
   ["植物油鎖住水分", "滋潤柔軟肌膚", "乾燥部位也適用"], ["Plant oils lock in moisture", "Leaves skin soft", "Good for dry patches"]),
 "gelee": ("jar", dict(s_dry=3.2, s_lines=2.2), "含蝦紅素的凝凍保濕霜。", "A gel moisturiser with astaxanthin.",
   ["蝦紅素：抗氧化", "清爽保濕，適合濕熱氣候", "肌膚看起來更有彈性"], ["Astaxanthin is an antioxidant", "Light hydration for humid weather", "Skin looks bouncier"]),
 "aloecream": ("tube", dict(s_dry=3.9), "質地超輕盈的蘆薈保濕霜。", "An ultra-light aloe moisturiser.",
   ["蘆薈舒緩保濕", "質地清爽", "適合濕熱氣候"], ["Aloe soothes and hydrates", "Light texture", "Good in humid weather"]),
 "spfb": ("tube", dict(s_sun=4, s_dull=1), "SPF 50 廣效防曬，同時提亮膚色。", "Broad-spectrum SPF 50 that also brightens.",
   ["UVA＋UVB 防護", "提亮、均勻膚色", "質地絲滑，好推開"], ["UVA and UVB protection", "Brightens and evens skin tone", "Silky and easy to spread"]),
 "spf": ("tube", dict(s_sun=3.9), "SPF 50+ 廣效防曬乳。", "A broad-spectrum SPF 50+ sunscreen.",
   ["UVA＋UVB 防護", "含維他命 E 與綠茶萃取", "戶外活動適用"], ["UVA and UVB protection", "With vitamin E and green tea extract", "Made for time outdoors"]),
}
KITS = {"riserest", "dailykit", "wellkit", "core3", "agesmart", "jump", "detoxkit"}
IS, PR, LV, CL = "Isotonix®", "Prime™", "Lumière de Vie®", "Cellular Laboratories®"
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "products-data.py"), encoding="utf-8").read())

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "products")
os.makedirs(out, exist_ok=True)
for k, rows in DATA.items():
    items = []
    for t, h, n, en, v, p, img in rows:
        form, w, d, den, b, ben = T[t]
        it = {"h": h, "n": n, "en": en, "v": v, "p": p, "img": CDN[k] + img, "d": d, "den": den, "b": b, "ben": ben, "t": w, "form": form}
        if t in KITS: it["kit"] = 1
        items.append(it)
    hs = [i["h"] for i in items]; assert len(hs) == len(set(hs)), k
    with open(os.path.join(out, k + ".json"), "w", encoding="utf-8") as f:
        f.write('{"updated":"%s","items":[\n%s\n]}\n' % (UPDATED, ",\n".join(json.dumps(i, ensure_ascii=False, separators=(",", ":")) for i in items)))
    print(k, len(items))
