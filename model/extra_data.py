"""Extra training and test data for Kavach, added Dec 2026.

Sources
-------
* OFFICIAL_SCAMS: written by us from the scam methods described in public
  I4C advisories (https://i4c.mha.gov.in/advisories.aspx) and the RBI
  BE(A)WARE booklet. They are synthetic, mapped to the model's 10 scam types.
* OFFICIAL_QUOTES: the only scam messages quoted word for word in those
  documents. Kept OUT of training and used as a small real test set.
* SAFE_EXTRA: hand-written normal messages that look money-related
  (refunds, bills, OTPs), to cut false alarms.
* data/uci_ham.txt: the 4,827 "ham" (normal) messages from the UCI SMS Spam
  Collection (Almeida & Hidalgo, CC BY 4.0,
  https://archive.ics.uci.edu/dataset/228/sms+spam+collection).
  A fixed sample is used for training; the rest is a real-world test set
  for false alarms. UCI "spam" is marketing spam, not scams, so it is not used.
"""
import os, random

OFFICIAL_SCAMS = [
    # (text, type)  -- written from I4C / RBI descriptions
    ("Sir I am army officer, I am sending payment for your sofa. Please accept the request and enter UPI PIN to receive money.", "refund_collect"),
    ("Aapka refund Rs 2,499 pending hai. Paytm par request accept karke PIN daalein, paisa turant aa jayega.", "refund_collect"),
    ("Congratulations! Cashback of Rs 5,000 credited. Approve the collect request to claim now.", "refund_collect"),
    ("Scan this QR code to receive your prize money of Rs 10,000.", "refund_collect"),
    ("Bhai payment bhejne ke liye ye QR scan karo, paise tumhare account me aa jayenge.", "refund_collect"),
    ("I am interested in your bike on OLX. I am in army, I will send advance, just approve the request on your UPI app.", "refund_collect"),
    ("This is CBI officer. A parcel in your name with drugs and fake passports was seized. Stay on video call. You are under digital arrest. Transfer amount to RBI verification account.", "digital_arrest"),
    ("Mumbai Police se bol raha hoon. Aapke Aadhaar se money laundering hui hai. Kisi ko mat batana, verification ke liye paise transfer karo.", "digital_arrest"),
    ("Your mobile number is linked to illegal activity. Narcotics department will arrest you. Do not disconnect, stay on Skype call.", "digital_arrest"),
    ("Your KYC has expired. Update immediately or your bank account will be suspended. Call 98XXXXXXXX.", "kyc_expiry"),
    ("Dear customer your account will be blocked today. Share the OTP sent to you to stop unauthorised transaction.", "customer_care"),
    ("For your refund please transfer Rs 10 to this UPI ID for verification, the full amount will be returned.", "customer_care"),
    ("To fix the issue in your account please install AnyDesk and share the code with our executive.", "customer_care"),
    ("I am calling from customer care. Your money is not safe, move it to this safe account now.", "customer_care"),
    ("Dear consumer, your electricity connection will be cut tonight. Call officer immediately on 8XXXXXXXXX.", "utility_disconnect"),
    ("Bijli ka connection aaj raat 9:30 baje kat jayega, pichla bill update nahi hua. Officer ko turant call karein.", "utility_disconnect"),
    ("Earn Rs 3000 daily from home by liking YouTube videos. Contact HR on wa.me/91XXXXXXXXXX", "job_task"),
    ("Your task earnings Rs 18,400 are ready. Pay Rs 4,999 tax to withdraw.", "job_task"),
    ("CAPTCHA typing job, Rs 25,000 per month. Pay registration fee Rs 1,500 to start.", "job_task"),
    ("Earn commission! Receive money in your account and forward it to our partner, keep 10%.", "job_task"),
    ("PM Yojana ke tahat aapko Rs 50,000 milenge. Processing fee Rs 999 is number par bhejein.", "prize"),
    ("Spin and win! You won Rs 7,500 cashback. Approve the payment request to claim.", "prize"),
    ("Congratulations! You won Rs 25 lakh in KBC lottery. Pay GST Rs 12,500 to release your prize.", "prize"),
    ("CM welfare scheme: Rs 1 lakh assistance approved for you. Pay registration charges to receive the amount.", "prize"),
    ("Dear, I made 300% profit on this trading app. Invest Rs 50,000 today, I will guide you.", "investment"),
    ("Join our crypto group, double your money in 7 days. Send Rs 10,000 to start.", "investment"),
    ("Your courier delivery failed. To reschedule dial *21*98XXXXXXXX# now.", "parcel_customs"),
    ("Your FASTag annual pass is ready. Pay Rs 3,000 using the QR on our website to activate.", "parcel_customs"),
]

OFFICIAL_QUOTES = [
    # Verbatim from official documents -- TEST ONLY, never trained on.
    ("Your Electricity Power will be disconnected tonight at 9:30 pm because your previous month bill was not updated. Please immediately contact with our electricity officer 9898XXXXXX", "utility_disconnect", "I4C Cyber Crime Information 156"),
    ("Your CV has been selected for a job", "job_task", "I4C Cyber Crime Information 160"),
    ("Accept this job and earn daily salary", "job_task", "I4C Cyber Crime Information 160"),
    ("Please enter PIN to receive money!!", "refund_collect", "RBI BE(A)WARE booklet"),
]

SAFE_EXTRA = [
    "Rs 450.00 debited from A/c XX1234 to VPA chaiwala@upi. Not you? Call the number on your card.",
    "Your OTP for login is 482913. Do not share it with anyone.",
    "Your order has been delivered. Rate your experience.",
    "Refund of Rs 799 for your order has been processed to your original payment method. It may take 5-7 days.",
    "Beta, school fees ke 12,000 bhej dena aaj.",
    "Rs 2,000 received from RAHUL S via UPI. Ref 6123XXXX.",
    "Your electricity bill of Rs 1,240 is due on 25-12-26. Pay via the official app or website.",
    "Dinner split: please send Rs 650 to my UPI.",
    "Your job application has been received. We will contact you if shortlisted.",
    "Interview scheduled for Monday 11 am at our office. Please bring your documents.",
    "Your courier will be delivered today between 2 and 5 pm.",
    "Cashback of Rs 15 credited for your recharge.",
]

UCI_TRAIN_N = 800  # UCI normal messages used for training; the rest are a test set

def uci_ham_split(seed=11):
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "uci_ham.txt")
    ham = [l.strip() for l in open(path, encoding="utf-8") if l.strip()]
    rnd = random.Random(seed)
    rnd.shuffle(ham)
    return ham[:UCI_TRAIN_N], ham[UCI_TRAIN_N:]

def extra_rows(copies=6):
    """Rows in the same (text, label, group) format as dataset.build()."""
    rows = []
    for i, (t, typ) in enumerate(OFFICIAL_SCAMS):
        rows += [(t, typ, f"official:{i}")] * copies
    for i, t in enumerate(SAFE_EXTRA):
        rows += [(t, "legit", f"safe_extra:{i}")] * copies
    train, _ = uci_ham_split()
    rows += [(t, "legit", f"uci:{i}") for i, t in enumerate(train)]
    return rows
