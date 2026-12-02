import { Segment, Template } from './notifications.models';

/**
 * Built-in, ready-made campaigns (quick-commerce style). They live in code,
 * not Firestore: they can't be deleted and need no backend. Picking one fills
 * the composer's text and, when set, a suggested audience filter.
 * Punjabi falls back to English (the app does this for any missing language).
 */
export interface Preset extends Template {
  /** Shown on the card. */
  category: 'Daily' | 'Offers' | 'Win-back' | 'Moments';
  /** Order-behaviour filter to start from (area/language/audience untouched). */
  segment?: Pick<Segment, 'behaviour' | 'value'>;
}

export const PRESET_PREFIX = 'preset:';

const p = (
  key: string,
  category: Preset['category'],
  name: string,
  en: [string, string],
  hi: [string, string],
  bn: [string, string],
  segment?: Preset['segment'],
): Preset => ({
  id: PRESET_PREFIX + key,
  category,
  name,
  copy: { title: en[0], body: en[1] },
  translations: {
    hi: { title: hi[0], body: hi[1] },
    bn: { title: bn[0], body: bn[1] },
  },
  ...(segment ? { segment } : {}),
});

export const PRESETS: Preset[] = [
  p(
    'morning',
    'Daily',
    'Morning essentials',
    [
      'Good morning! ☀️ Breakfast in minutes',
      'Milk, bread, eggs and more — delivered before your chai is ready. Order now!',
    ],
    [
      'सुप्रभात! ☀️ नाश्ता मिनटों में',
      'दूध, ब्रेड, अंडे और भी बहुत कुछ — आपकी चाय बनने से पहले आपके दरवाज़े पर। अभी ऑर्डर करें!',
    ],
    [
      'সুপ্রভাত! ☀️ ব্রেকফাস্ট মিনিটেই',
      'দুধ, পাউরুটি, ডিম আর আরও অনেক কিছু — চা তৈরির আগেই আপনার দরজায়। এখনই অর্ডার করুন!',
    ],
  ),
  p(
    'snacks',
    'Daily',
    'Evening snacks',
    [
      'Snack time? 🍿',
      'Chips, namkeen, cold drinks and more — delivered in minutes. Your evening cravings, sorted.',
    ],
    ['स्नैक टाइम? 🍿', 'चिप्स, नमकीन, कोल्ड ड्रिंक और बहुत कुछ — मिनटों में डिलीवर। शाम की भूख का इलाज तैयार।'],
    [
      'স্ন্যাক্সের সময়? 🍿',
      'চিপস, নমকিন, ঠান্ডা পানীয় আর আরও অনেক কিছু — মিনিটেই ডেলিভারি। সন্ধ্যার খিদে মিটবে এখনই।',
    ],
  ),
  p(
    'late-night',
    'Daily',
    'Late-night cravings',
    [
      'Late-night cravings? 🌙',
      'Ice cream, snacks and drinks at your door. We’re still delivering — order now!',
    ],
    [
      'देर रात भूख लगी? 🌙',
      'आइसक्रीम, स्नैक्स और ड्रिंक्स आपके दरवाज़े पर। हम अभी भी डिलीवर कर रहे हैं — अभी ऑर्डर करें!',
    ],
    [
      'রাতে খিদে পেয়েছে? 🌙',
      'আইসক্রিম, স্ন্যাক্স আর পানীয় আপনার দরজায়। আমরা এখনও ডেলিভারি দিচ্ছি — এখনই অর্ডার করুন!',
    ],
  ),
  p(
    'fresh',
    'Daily',
    'Fresh fruits & vegetables',
    [
      'Fresh stock just landed 🥭',
      'Farm-fresh fruits and vegetables are back in stock. Order now before they sell out!',
    ],
    ['ताज़ा स्टॉक आ गया 🥭', 'खेत से ताज़े फल और सब्ज़ियाँ फिर से उपलब्ध। खत्म होने से पहले अभी ऑर्डर करें!'],
    [
      'টাটকা স্টক এসে গেছে 🥭',
      'খেত থেকে টাটকা ফল আর সবজি আবার পাওয়া যাচ্ছে। শেষ হওয়ার আগেই অর্ডার করুন!',
    ],
  ),
  p(
    'weekend-sale',
    'Offers',
    'Weekend sale',
    [
      'Weekend sale is live 🎉',
      'Up to 50% off on snacks, drinks and more. Only till Sunday midnight — grab your favourites now!',
    ],
    ['वीकेंड सेल शुरू 🎉', 'स्नैक्स, ड्रिंक्स और बहुत कुछ पर 50% तक की छूट। सिर्फ़ रविवार रात तक — अभी खरीदें!'],
    [
      'উইকেন্ড সেল শুরু 🎉',
      'স্ন্যাক্স, পানীয় আর আরও অনেক কিছুতে ৫০% পর্যন্ত ছাড়। শুধু রবিবার রাত পর্যন্ত — এখনই কিনুন!',
    ],
  ),
  p(
    'free-delivery',
    'Offers',
    'Free delivery day',
    [
      'Free delivery today 🚚',
      'No delivery fee on any order today. Stock up on your daily essentials now!',
    ],
    ['आज फ्री डिलीवरी 🚚', 'आज हर ऑर्डर पर कोई डिलीवरी फीस नहीं। अभी रोज़मर्रा का सामान मंगवा लें!'],
    ['আজ ফ্রি ডেলিভারি 🚚', 'আজ যেকোনো অর্ডারে কোনো ডেলিভারি চার্জ নেই। এখনই দৈনন্দিন জিনিস কিনে নিন!'],
  ),
  p(
    'coupon',
    'Offers',
    'Coupon for you',
    [
      'A special coupon just for you 🎟️',
      'Tap to apply it and save on your next order. Hurry — valid for a limited time!',
    ],
    ['सिर्फ़ आपके लिए खास कूपन 🎟️', 'टैप करें और अगले ऑर्डर पर बचत करें। जल्दी करें — ऑफ़र सीमित समय के लिए!'],
    [
      'শুধু আপনার জন্য বিশেষ কুপন 🎟️',
      'ট্যাপ করে পরের অর্ডারে সাশ্রয় করুন। তাড়াতাড়ি — অফার সীমিত সময়ের জন্য!',
    ],
  ),
  p(
    'first-order',
    'Win-back',
    'First order nudge',
    [
      'Your first order is waiting 🛒',
      'Groceries, fruits and daily needs delivered in minutes. Place your first order today!',
    ],
    [
      'आपका पहला ऑर्डर इंतज़ार कर रहा है 🛒',
      'किराना, फल और रोज़ की ज़रूरतें मिनटों में। आज ही अपना पहला ऑर्डर करें!',
    ],
    [
      'আপনার প্রথম অর্ডার অপেক্ষা করছে 🛒',
      'মুদি, ফল আর রোজকার জিনিস মিনিটেই। আজই আপনার প্রথম অর্ডার দিন!',
    ],
    { behaviour: 'never_ordered', value: null },
  ),
  p(
    'miss-you',
    'Win-back',
    'We miss you',
    [
      'We miss you! 💛',
      'It’s been a while. Come back and enjoy something special on your next order.',
    ],
    ['हमें आपकी याद आई! 💛', 'काफ़ी समय हो गया। वापस आइए और अगले ऑर्डर पर कुछ खास पाइए।'],
    ['আপনাকে মিস করছি! 💛', 'অনেকদিন হয়ে গেল। ফিরে আসুন, পরের অর্ডারে পান বিশেষ কিছু।'],
    { behaviour: 'inactive_days', value: 14 },
  ),
  p(
    'cart-reminder',
    'Win-back',
    'Restock reminder',
    [
      'Running low on essentials? 🧺',
      'Atta, rice, oil, detergent — reorder your usual items in a few taps.',
    ],
    [
      'ज़रूरी सामान खत्म होने वाला है? 🧺',
      'आटा, चावल, तेल, डिटर्जेंट — अपना रोज़ का सामान कुछ ही टैप में फिर से मंगाएँ।',
    ],
    [
      'দরকারি জিনিস ফুরিয়ে আসছে? 🧺',
      'আটা, চাল, তেল, ডিটারজেন্ট — রোজকার জিনিস কয়েক ট্যাপেই আবার অর্ডার করুন।',
    ],
    { behaviour: 'ordered_within_days', value: 30 },
  ),
  p(
    'loyal',
    'Win-back',
    'Thank you, regulars',
    [
      'Thank you for being a regular 💛',
      'You’re one of our favourite customers. Here’s an exclusive treat on your next order — tap to see it.',
    ],
    [
      'हमारे साथ बने रहने के लिए धन्यवाद 💛',
      'आप हमारे सबसे खास ग्राहकों में से हैं। अगले ऑर्डर पर आपके लिए खास तोहफ़ा — टैप करके देखें।',
    ],
    [
      'নিয়মিত সঙ্গে থাকার জন্য ধন্যবাদ 💛',
      'আপনি আমাদের সবচেয়ে প্রিয় গ্রাহকদের একজন। পরের অর্ডারে আপনার জন্য বিশেষ উপহার — ট্যাপ করে দেখুন।',
    ],
    { behaviour: 'min_orders', value: 5 },
  ),
  p(
    'rain',
    'Moments',
    'Rainy day',
    [
      'It’s raining! ☔ Stay in, we’ll deliver',
      'Tea, pakoda mix, instant noodles and more at your door. Enjoy the weather from home.',
    ],
    [
      'बारिश हो रही है! ☔ घर पर रहिए, हम पहुँचाएँगे',
      'चाय, पकौड़ा मिक्स, इंस्टेंट नूडल्स और बहुत कुछ आपके दरवाज़े पर। मौसम का मज़ा घर से लीजिए।',
    ],
    [
      'বৃষ্টি পড়ছে! ☔ বাড়িতে থাকুন, আমরা পৌঁছে দেব',
      'চা, পকোড়া মিক্স, ইনস্ট্যান্ট নুডলস আর আরও অনেক কিছু আপনার দরজায়। বাড়ি থেকেই উপভোগ করুন।',
    ],
  ),
  p(
    'festive',
    'Moments',
    'Festive offers',
    [
      'Festive offers are here 🪔',
      'Sweets, dry fruits, puja essentials and gifts — everything for the celebrations, delivered fast.',
    ],
    [
      'त्योहारी ऑफ़र आ गए 🪔',
      'मिठाइयाँ, ड्राई फ्रूट्स, पूजा का सामान और गिफ्ट्स — त्योहार की हर ज़रूरत, फटाफट डिलीवरी।',
    ],
    [
      'উৎসবের অফার এসে গেছে 🪔',
      'মিষ্টি, ড্রাই ফ্রুটস, পুজোর সামগ্রী আর উপহার — উৎসবের সব কিছু, দ্রুত ডেলিভারি।',
    ],
  ),
  p(
    'new-arrivals',
    'Moments',
    'New arrivals',
    ['New on the shelf ✨', 'Fresh new products just added in your area. Tap to see what’s new!'],
    ['नए प्रोडक्ट्स आ गए ✨', 'आपके इलाके में नए प्रोडक्ट्स जोड़े गए हैं। क्या नया है, टैप करके देखें!'],
    ['নতুন পণ্য এসে গেছে ✨', 'আপনার এলাকায় নতুন পণ্য যোগ হয়েছে। কী নতুন, ট্যাপ করে দেখুন!'],
  ),
];

export function findPreset(id: string | null | undefined): Preset | undefined {
  return id ? PRESETS.find((x) => x.id === id) : undefined;
}
