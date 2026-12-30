// Made-up people and job ads for the CV and letter tests, one for each script a CV is printed in.
// No real person or employer.
type Job = { title: string; organisation: string; place: string; from: string; to: string };

export type Person = {
  name: string;
  email: string;
  phone: string;
  birth: string;
  /** The first is the one a one-page CV keeps; the others push it onto a second page. */
  jobs: Job[];
  duties: string[];
  education: Job;
  skills: string[];
  ad: { company: string; title: string; place: string; text: string };
};

export const latin: Person = {
  name: "Jonas Weidner",
  email: "jonas.weidner@example.org",
  phone: "+49 30 5550 1927",
  birth: "14.03.1991",
  jobs: [
    { title: "Lagerleiter", organisation: "Havelmann Logistik", place: "Potsdam", from: "2021", to: "heute" },
    { title: "Schichtleiter Versand", organisation: "Brückner & Söhne", place: "Berlin", from: "2017", to: "2021" },
    { title: "Fachkraft für Lagerlogistik", organisation: "Nordkai Spedition", place: "Hamburg", from: "2013", to: "2017" },
  ],
  duties: [
    "Dienstpläne für die Früh- und Spätschicht im Wareneingang und im Versand erstellt und mit dem Betriebsrat abgestimmt.",
    "Neue Kolleginnen und Kollegen an Handscannern, Flurförderzeugen und in den Sicherheitsregeln eingewiesen.",
    "Die jährliche Inventur vorbereitet, Zählteams eingeteilt und Abweichungen mit der Buchhaltung geklärt.",
    "Gefahrgutsendungen nach den geltenden Vorschriften verpackt, gekennzeichnet und dokumentiert.",
    "Reklamationen von Speditionen aufgenommen, Lieferpapiere geprüft und Gutschriften veranlasst.",
    "Lagerplätze neu geordnet, damit häufig bestellte Artikel nahe an den Packtischen liegen.",
    "Wartungstermine für Stapler, Rolltore und Förderbänder geplant und mit den Dienstleistern vereinbart.",
    "Kennzahlen zu Durchlaufzeiten und Fehlerquoten ausgewertet und in der Wochenrunde vorgestellt.",
    "Zollunterlagen für Sendungen in die Schweiz und nach Norwegen zusammengestellt.",
    "Die Umstellung auf ein neues Lagerverwaltungssystem im eigenen Bereich begleitet und getestet.",
  ],
  education: { title: "Ausbildung zum Fachlageristen", organisation: "Oberstufenzentrum Spandau", place: "Berlin", from: "2010", to: "2013" },
  skills: ["SAP EWM", "Staplerschein", "Gefahrgut nach ADR", "Dienstplanung"],
  ad: {
    company: "Kranich Versand",
    title: "Leitung Lager",
    place: "Berlin",
    text: "Wir suchen für unser Lager in Berlin eine Leitung mit Erfahrung in der Schichtplanung und im Versand. Sie bringen SAP-Kenntnisse mit und die Freude an einem Team, das zusammenhält.",
  },
};

export const arabic: Person = {
  name: "ليلى الحداد",
  email: "layla.haddad@example.org",
  phone: "+971 4 555 0182",
  birth: "١٢ مايو ١٩٩٠",
  jobs: [
    { title: "محاسبة أولى", organisation: "شركة الواحة للتجارة", place: "دبي", from: "٢٠٢٠", to: "الآن" },
    { title: "محاسبة", organisation: "مجموعة المنارة", place: "الشارقة", from: "٢٠١٦", to: "٢٠٢٠" },
    { title: "محاسبة مبتدئة", organisation: "مكتب النخيل للتدقيق", place: "عمّان", from: "٢٠١٣", to: "٢٠١٦" },
  ],
  duties: [
    "أعددت القوائم المالية الشهرية وراجعت أرصدة الحسابات مع مديري الأقسام قبل إغلاق الدفاتر.",
    "تابعت فواتير الموردين وجدولة المدفوعات ونسقت مع البنك بشأن التحويلات الخارجية.",
    "راجعت كشوف الرواتب وتأكدت من مطابقتها لسجلات الحضور وعقود العمل.",
    "أعددت إقرارات ضريبة القيمة المضافة وحفظت المستندات المؤيدة لها بشكل منظم.",
    "دربت زميلين جديدين على نظام المحاسبة Oracle وعلى إجراءات الإقفال الشهري.",
    "نظمت الجرد السنوي للأصول الثابتة وسجلت الفروقات وتابعت معالجتها.",
    "أعددت تقارير التدفقات النقدية الأسبوعية وقدمتها إلى المدير المالي.",
    "عملت مع المدققين الخارجيين ووفرت لهم المستندات والإيضاحات المطلوبة في موعدها.",
    "راجعت سياسة المصروفات النثرية واقترحت نموذجا أوضح لطلبات الصرف.",
    "طابقت كشوف حسابات العملاء وتابعت المبالغ المتأخرة مع فريق المبيعات.",
  ],
  education: { title: "بكالوريوس المحاسبة", organisation: "الجامعة الأردنية", place: "عمّان", from: "٢٠٠٩", to: "٢٠١٣" },
  skills: ["Oracle", "Microsoft Excel", "ضريبة القيمة المضافة", "إعداد الميزانيات"],
  ad: {
    company: "شركة الندى للأغذية",
    title: "مدير حسابات",
    place: "Dubai",
    text: "نبحث عن محاسب ذي خبرة في إعداد القوائم المالية ومتابعة الموردين في مقرنا في دبي. يشترط العمل على أنظمة المحاسبة والقدرة على التنسيق مع المدققين.",
  },
};

export const hindi: Person = {
  name: "अनिरुद्ध कुलकर्णी",
  email: "aniruddha.kulkarni@example.org",
  phone: "+91 20 5550 4410",
  birth: "7 जुलाई 1993",
  jobs: [
    { title: "वरिष्ठ नर्स", organisation: "सह्याद्रि जीवन अस्पताल", place: "पुणे", from: "2021", to: "अब तक" },
    { title: "स्टाफ़ नर्स", organisation: "गोदावरी नर्सिंग होम", place: "नासिक", from: "2018", to: "2021" },
    { title: "प्रशिक्षु नर्स", organisation: "कृष्णा सामुदायिक चिकित्सालय", place: "सातारा", from: "2016", to: "2018" },
  ],
  duties: [
    "सर्जिकल वार्ड में मरीज़ों की निगरानी की और हर पाली के अंत में डॉक्टरों को उनकी स्थिति की जानकारी दी।",
    "दवाइयाँ निर्धारित समय पर दीं और हर खुराक को मरीज़ के रिकॉर्ड में सावधानी से दर्ज किया।",
    "ऑपरेशन के बाद घाव की पट्टी बदली और संक्रमण के लक्षण दिखने पर तुरंत सूचना दी।",
    "नई नर्सों को वार्ड की प्रक्रियाओं, उपकरणों और स्वच्छता के नियमों का प्रशिक्षण दिया।",
    "आपातकालीन ट्रॉली की नियमित जाँच की और कम पड़ रही सामग्री समय पर मँगवाई।",
    "मरीज़ों के परिजनों को घर पर देखभाल और दवाओं के बारे में सरल भाषा में समझाया।",
    "रक्तचाप, शुगर और ऑक्सीजन के स्तर की जाँच करके चार्ट अद्यतन रखे।",
    "रात की पाली में सहायक कर्मचारियों का कार्य विभाजन किया और उनकी मदद की।",
    "अस्पताल के संक्रमण नियंत्रण अभियान में अपने वार्ड का प्रतिनिधित्व किया।",
    "भर्ती और छुट्टी के कागज़ात पूरे किए और बिलिंग विभाग से तालमेल रखा।",
    "गंभीर मरीज़ों को आईसीयू में भेजते समय उनकी पूरी जानकारी वहाँ की टीम को सौंपी।",
    "बुज़ुर्ग मरीज़ों को करवट दिलाने और चलने-फिरने में मदद की ताकि घाव न बनें।",
    "हर महीने वार्ड के भंडार का मिलान किया और दवा काउंटर को कमी की सूची भेजी।",
    "रक्तदान शिविर और टीकाकरण के दिनों में पंजीकरण और निगरानी का काम संभाला।",
  ],
  education: { title: "बी.एससी. नर्सिंग", organisation: "भारती विद्यापीठ", place: "पुणे", from: "2012", to: "2016" },
  skills: ["गहन देखभाल", "ईसीजी", "संक्रमण नियंत्रण", "रिकॉर्ड प्रबंधन"],
  ad: {
    company: "आरोग्य धाम अस्पताल",
    title: "वार्ड प्रभारी नर्स",
    place: "Pune",
    text: "पुणे में हमारे अस्पताल को वार्ड के लिए अनुभवी नर्स चाहिए। आपको मरीज़ों की देखभाल, दवाओं का रिकॉर्ड और नए कर्मचारियों का मार्गदर्शन करना होगा।",
  },
};

export const japanese: Person = {
  name: "佐伯 真央",
  email: "mao.saeki@example.org",
  phone: "+81 3 5550 2291",
  birth: "1994年9月3日",
  jobs: [
    { title: "店舗副店長", organisation: "株式会社みなと書房", place: "横浜市", from: "2021年4月", to: "現在" },
    { title: "販売担当", organisation: "青葉文具株式会社", place: "川崎市", from: "2018年4月", to: "2021年3月" },
    { title: "接客スタッフ", organisation: "喫茶こもれび", place: "東京都", from: "2016年4月", to: "2018年3月" },
  ],
  duties: [
    "アルバイトを含むスタッフの勤務表を作成し、繁忙期の人員配置を店長と相談して決めました。",
    "売上と在庫のデータを毎週確認し、発注数の見直しと返品の手続きを担当しました。",
    "新人スタッフにレジ操作、接客の基本、商品の陳列方法を指導しました。",
    "地域の学校と連携して読書週間の企画を立て、売り場の展示を作りました。",
    "お客様からのご意見を記録し、改善案を朝礼で共有しました。",
    "棚卸しの手順書を作り直し、担当ごとの分担を分かりやすくしました。",
    "出版社の営業担当と打ち合わせを行い、フェアの日程と納品数を調整しました。",
    "閉店後の現金確認と日報の作成を行い、本部へ報告しました。",
    "店舗の公式SNSで新刊とイベントの案内を書きました。",
    "消防訓練と防犯の確認を定期的に実施し、記録を保管しました。",
  ],
  education: { title: "文学部日本文学科 卒業", organisation: "神奈川大学", place: "横浜市", from: "2012年4月", to: "2016年3月" },
  skills: ["在庫管理", "Microsoft Excel", "接客", "売り場づくり"],
  ad: {
    company: "株式会社ひだまり堂",
    title: "店長候補",
    place: "Tokyo",
    text: "東京の書店で店長候補を募集します。スタッフの育成、在庫と売上の管理、売り場づくりの経験がある方を歓迎します。",
  },
};
