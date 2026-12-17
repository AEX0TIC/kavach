"""Seed dataset for Kavach's scam-message classifier.

Hand-written templates (English, Hinglish, Hindi, Bengali) based on publicly
reported Indian UPI / cyber-fraud patterns, expanded with slot-filling.
This is a SEED set for the prototype; production would train on Paytm's
consented user reports + NPCI/I4C suspect-registry signals.
"""
import random

random.seed(7)

AMT = ["499", "999", "1,999", "2,499", "4,999", "9,999", "15,000", "24,500", "49,000", "1,20,000"]
BANK = ["SBI", "HDFC", "ICICI", "Axis", "PNB", "Bank of Baroda", "Kotak", "Canara"]
NAME = ["Rahul", "Priya", "Amit", "Sneha", "Ravi", "Pooja", "Arjun", "Ananya", "Suman", "Rupa"]
SHOP = ["Sharma Kirana", "Gupta General Store", "Annapurna Sweets", "Raj Medical", "City Mobile Point", "Maa Tara Stores"]
LINK = ["bit.ly/kyc-upd8", "tinyurl.com/refnd-now", "sbi-kyc-verify.in", "paytm-refund.co", "rb1-help.top", "upi-claim.xyz"]
PHONE = ["9876543210", "8123456789", "7012345678", "9933221100"]
CITY = ["Mumbai", "Delhi", "Kolkata", "Bengaluru", "Agartala", "Lucknow"]

def f(t):
    return t.format(
        amt=random.choice(AMT), bank=random.choice(BANK), name=random.choice(NAME),
        shop=random.choice(SHOP), link=random.choice(LINK), phone=random.choice(PHONE),
        city=random.choice(CITY), otp=random.randint(100000, 999999),
        ref=random.randint(10**11, 10**12 - 1), d=random.randint(1, 28),
    )

T = {
 "kyc_expiry": [
  "Dear customer your {bank} KYC has expired. Your account will be blocked today. Update KYC immediately at {link}",
  "URGENT: Your UPI ID will be suspended in 24 hrs due to pending KYC. Click {link} to verify PAN",
  "Your {bank} account is temporarily locked. Complete re-KYC now {link} or call {phone}",
  "Aapka {bank} KYC expire ho gaya hai, account aaj band ho jayega. Turant update karein {link}",
  "प्रिय ग्राहक, आपका KYC अपडेट नहीं है। आज खाता बंद कर दिया जाएगा। तुरंत इस लिंक पर अपडेट करें {link}",
  "আপনার {bank} অ্যাকাউন্টের KYC মেয়াদ শেষ। আজই অ্যাকাউন্ট বন্ধ হয়ে যাবে। এখনই আপডেট করুন {link}",
  "Your PAN is not linked, wallet will be deactivated. Share OTP with our executive to complete KYC",
 ],
 "digital_arrest": [
  "This is CBI officer calling. A parcel with drugs in your name was seized at {city} airport. You are under digital arrest. Transfer Rs {amt} for verification or face arrest",
  "Mumbai Police Cyber Cell: Your Aadhaar is linked to money laundering case. Stay on video call and do not tell anyone. Pay security deposit Rs {amt}",
  "Aapke naam par FIR darj hai. Aap digital arrest mein hain. Kisi ko mat batana, verification ke liye Rs {amt} RBI safe account mein bhejiye",
  "आपके आधार से मनी लॉन्ड्रिंग केस जुड़ा है। आप डिजिटल अरेस्ट में हैं। किसी को न बताएं और {amt} रुपये सुरक्षित खाते में भेजें",
  "আপনার নামে মাদক পার্সেল ধরা পড়েছে। আপনি ডিজিটাল অ্যারেস্টে আছেন। কাউকে বলবেন না, যাচাইয়ের জন্য {amt} টাকা পাঠান",
  "Narcotics bureau notice: arrest warrant issued against you. To avoid arrest transfer {amt} to the RBI verification account now",
 ],
 "refund_collect": [
  "You have received a refund of Rs {amt}. Approve the collect request and enter UPI PIN to receive money",
  "Congratulations! Cashback Rs {amt} credited. Enter your UPI PIN to accept the payment request",
  "Your order refund Rs {amt} is pending. Scan this QR and enter PIN to get refund in account",
  "Refund paane ke liye request accept karke UPI PIN daaliye, Rs {amt} turant aa jayenge",
  "रिफंड {amt} रुपये पाने के लिए रिक्वेस्ट स्वीकार करें और UPI पिन डालें",
  "{amt} টাকা রিফান্ড পেতে রিকোয়েস্ট অ্যাকসেপ্ট করে UPI পিন দিন",
  "OLX buyer here, I am sending Rs {amt} advance, just approve the request on your app and enter PIN",
 ],
 "prize": [
  "Congratulations! You won Rs 25 lakh in KBC lucky draw. Pay processing fee Rs {amt} to claim prize. Call {phone}",
  "Your number won iPhone in Diwali bumper lottery. Pay GST Rs {amt} to release prize {link}",
  "Badhai ho! Aapne lucky draw mein car jeeti hai. Registration fee Rs {amt} bhejiye",
  "बधाई हो! आपने 25 लाख की लॉटरी जीती है। प्रोसेसिंग फीस {amt} रुपये भेजें",
  "অভিনন্দন! আপনি লটারিতে ২৫ লাখ টাকা জিতেছেন। প্রসেসিং ফি {amt} টাকা পাঠান",
 ],
 "job_task": [
  "Part time job: earn Rs 3000 daily by liking YouTube videos. Complete tasks, deposit Rs {amt} to unlock VIP tasks",
  "Work from home, daily payout. Prepaid task: invest Rs {amt} and get 30% commission today. Telegram {link}",
  "Ghar baithe kamaiye Rs 5000 roz. Task complete karne ke liye pehle Rs {amt} deposit karein",
  "घर बैठे रोज 5000 कमाएं। टास्क अनलॉक करने के लिए {amt} रुपये जमा करें",
  "বাড়ি বসে দিনে ৫০০০ টাকা আয়। টাস্ক আনলক করতে {amt} টাকা জমা দিন",
 ],
 "investment": [
  "Join our VIP stock tips group. Guaranteed 300% returns in 1 month. Transfer Rs {amt} to start trading on our app {link}",
  "Crypto IPO allotment confirmed, send Rs {amt} to blocked trading account to receive shares. Returns guaranteed",
  "Paisa double scheme: invest Rs {amt} today and get double in 15 days, 100% guaranteed",
  "गारंटीड 200% रिटर्न। आज ही {amt} रुपये निवेश करें, पैसा 15 दिन में डबल",
  "নিশ্চিত দ্বিগুণ রিটার্ন। আজই {amt} টাকা বিনিয়োগ করুন",
 ],
 "utility_disconnect": [
  "Dear consumer your electricity power will be disconnected tonight at 9.30 pm because previous month bill was not updated. Call officer {phone}",
  "Electricity Board: bill pending, connection cut today. Pay Rs {amt} immediately to {phone}@upi",
  "Aaj raat bijli connection kaat diya jayega. Bill update ke liye turant officer ko call karein {phone}",
  "आज रात 9:30 बजे बिजली कनेक्शन काट दिया जाएगा। तुरंत अधिकारी को कॉल करें {phone}",
  "আজ রাতে বিদ্যুৎ সংযোগ বিচ্ছিন্ন করা হবে। বিল আপডেট করতে এখনই অফিসারকে ফোন করুন {phone}",
 ],
 "parcel_customs": [
  "India Post: your parcel is held at warehouse due to incomplete address. Pay Rs 25 redelivery fee {link}",
  "Customs duty pending on your international gift parcel. Pay Rs {amt} today or parcel will be returned",
  "Aapka parcel customs mein ruka hai, Rs {amt} duty bhar kar release karein {link}",
  "আপনার পার্সেল কাস্টমসে আটকে আছে। {amt} টাকা শুল্ক দিন {link}",
 ],
 "wrong_transfer": [
  "Sorry I sent Rs {amt} to your number by mistake, it was my son's fees. Please return to my UPI urgently",
  "Bhaiya galti se aapke account mein Rs {amt} chale gaye, please wapas bhej dijiye, hospital ka paisa hai",
  "गलती से आपके खाते में {amt} रुपये चले गए, कृपया तुरंत वापस भेजें",
  "ভুল করে আপনার নম্বরে {amt} টাকা চলে গেছে, দয়া করে ফেরত পাঠান",
 ],
 "customer_care": [
  "Paytm customer care here. Your wallet is blocked. Install AnyDesk and share the code to unblock",
  "{bank} helpline: to stop the unauthorised debit share the OTP {otp} you just received",
  "Your credit card reward points Rs {amt} expire today. Share OTP to redeem now",
  "Customer care se bol raha hoon, screen share app download kariye aur OTP bataiye",
  "আমি ব্যাংক থেকে বলছি, কার্ড ব্লক হয়েছে। এখনই OTP বলুন",
  "मैं बैंक से बोल रहा हूं, आपका कार्ड ब्लॉक है। ओटीपी बताइए",
 ],
}

LEGIT = [
 "Rs {amt} debited from A/c XX1234 on {d}-12 to {shop}. UPI Ref {ref}. Not you? Call 1800-111-111",
 "Rs {amt} credited to your {bank} A/c XX5678 by {name}. UPI Ref {ref}",
 "{otp} is your OTP for login. Do not share it with anyone. {bank} never asks for OTP",
 "Your electricity bill of Rs {amt} for Nov is generated. Due date {d} Dec. Pay via the official app",
 "Hi {name} here, sending the money for dinner last night, check once",
 "Bhai paise bhej diye, check kar lena. Kal milte hain",
 "Payment of Rs {amt} received at {shop}. Thank you for shopping",
 "Your order has been shipped and will be delivered by {d} Dec. Track in app",
 "Salary of Rs {amt} credited to your account XX4321",
 "Mummy ne kaha {amt} bhej do fees ke liye, maine bhej diya",
 "मैंने किराये के {amt} रुपये भेज दिए हैं, देख लेना",
 "आपके खाते से {amt} रुपये {shop} को भेजे गए। UPI संदर्भ {ref}",
 "দাদা টাকা পাঠিয়ে দিয়েছি, দেখে নিও",
 "আপনার অ্যাকাউন্টে {amt} টাকা জমা হয়েছে। UPI রেফ {ref}",
 "Your mobile recharge of Rs {amt} is successful. Validity 28 days",
 "Reminder: your SIP of Rs {amt} will be debited on {d}th",
 "{name}: can you send my share of the cab, Rs {amt}",
 "Your FASTag was recharged with Rs {amt}",
 "Gas cylinder booking confirmed. Amount Rs {amt} to be paid on delivery",
 "Hey are we still meeting at 6? I'll pay for coffee",
 "Thank you for paying school fees Rs {amt}. Receipt no {ref}",
 "Rent for December Rs {amt} sent. Please confirm",
 "{bank}: Your card ending 4455 was used for Rs {amt} at {shop}. If not you, block via app",
 "Your insurance premium of Rs {amt} is due on {d} Dec",
 "Dukaan ka bill {amt} hua, QR pe bhej diya",
 "আমি ভাড়ার {amt} টাকা পাঠিয়ে দিলাম",
 "पापा, मैंने बिजली का बिल {amt} रुपये भर दिया",
 "OTP {otp} for your Paytm login. Valid for 10 minutes. Do not share",
 "Your KYC is complete. Thank you for updating your details at the branch",
 "Congratulations on your new job {name}! Party when?",
 "Your loan EMI of Rs {amt} was paid successfully",
 "Bijli ka bill {amt} aaya hai is mahine, maine app se bhar diya",
 "Your parcel from {city} was delivered today. Rate your experience",
 "Cashback of Rs 25 credited to your wallet for paying bill",
 "Refund of Rs {amt} for cancelled order has been credited to your original payment method",
 "Dear customer, your account statement for Nov is ready in the app",
 "Mama ne {amt} bheje hain tumhare liye, Diwali gift",
 "আজ সন্ধ্যায় দেখা হবে, আমি টাকা নিয়ে আসব",
 "আপনার বিদ্যুৎ বিল {amt} টাকা, শেষ তারিখ {d} ডিসেম্বর",
 "आपका ऑर्डर कल तक पहुंच जाएगा",
 "आपका रिफंड {amt} रुपये मूल खाते में जमा कर दिया गया है",
 "Paid Rs {amt} to {shop} via UPI. Thank you",
 "Your mutual fund units were allotted. NAV as on {d} Dec",
 "Team lunch tomorrow, everyone send {amt} to {name}",
]

def build(n_per_template=12):
    rows = []
    for label, temps in T.items():
        for gi, t in enumerate(temps):
            for _ in range(n_per_template):
                rows.append((f(t), label, f"{label}:{gi}"))
    for gi, t in enumerate(LEGIT):
        for _ in range(n_per_template):
            rows.append((f(t), "legit", f"legit:{gi}"))
    random.shuffle(rows)
    return rows
