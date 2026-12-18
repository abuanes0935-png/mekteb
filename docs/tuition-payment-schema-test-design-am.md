# የክፍያ እና የትምህርት ክፍያ ዳታቤዝ አወቃቀር — ሙከራ ንድፍ

**ሁኔታ:** ንድፍ ብቻ ነው። በሥራ ላይ ያለ ዳታቤዝ ላይ አልተተገበረም።

## 1. የንድፉ መርሆዎች

- የመሠረት ገንዘብ ETB ይቆያል።
- የክፍያ መዝገብ ከተማሪ ወርሃዊ ክፍያ ግዴታ የተለየ ይሆናል።
- ከፊል ክፍያ፣ ቅድሚያ ክፍያ እና አንድ ክፍያን ለብዙ ወራት መመደብ በተወሰነ ፖሊሲ ብቻ ይከፈታል።
- የተፈጸመ ክፍያ በቀጥታ አይሰረዝም፤ ማስተካከያ በተለየ የተመላሽ/ማስተካከያ መዝገብ ይደረጋል።
- የክፍያ ማስረጃ በግል ማከማቻ ይቀመጣል፤ በዳታቤዝ ውስጥ የፋይሉ መለያ ብቻ ይያዛል።
- የተማሪ ስም ብቻ የመለያ ማዛመጃ መሠረት አይሆንም።

## 2. የሚፈለጉ ሰንጠረዦች

### tuition_charges — የተማሪ ወርሃዊ ክፍያ ግዴታ
- id: ዋና መለያ
- student_id: የተማሪ ቋሚ መለያ
- billing_period: YYYY-MM
- currency: በመጀመሪያ ETB
- amount_due: የዚያ ወር የሚከፈል መጠን
- status: open / partially_paid / paid / waived / cancelled
- created_at, created_by

ገደብ: አንድ ተማሪ ለአንድ የክፍያ ወር አንድ የመጀመሪያ ግዴታ ብቻ ይኖረዋል። የተለየ ማስተካከያ በadjustments ይመዘገባል።

### tuition_payments — የተቀበሉ ክፍያዎች
- id: ዋና መለያ
- student_id
- amount
- currency
- payment_method
- provider
- provider_reference
- receipt_number
- paid_at
- status: pending / posted / reversed
- idempotency_key
- received_by, created_at

### tuition_payment_allocations — ክፍያን ለወር ግዴታ መመደብ
- id
- payment_id
- charge_id
- allocated_amount
- created_at, created_by

አንድ ክፍያ ለብዙ ወራት ሊመደብ ይችላል፤ ይህ ባህሪ የክፍያ ፖሊሲ ከተፈቀደ በኋላ ብቻ ይነቃል።

### tuition_payment_proofs — የክፍያ ማስረጃዎች
- id
- student_id
- amount, currency
- payment_method, provider, provider_reference
- paid_at
- private_file_key
- status: pending / approved / rejected
- review_note, reviewed_by, reviewed_at
- payment_id: ከተፈቀደ ክፍያ ጋር የሚያገናኝ
- created_at

### tuition_adjustments — ቅናሽ፣ ይቅርታ እና ማስተካከያ
- id
- student_id, charge_id
- adjustment_type: discount / scholarship / waiver / correction
- amount, currency
- reason
- approved_by, approved_at
- created_at

### finance_receipt_sequences — የደረሰኝ ቁጥር ተከታታይ
- id
- scope_key: የቅርንጫፍ/ዓመት ወሰን ከተወሰነ
- next_number
- updated_at

የደረሰኝ ቁጥር በዳታቤዝ ግብይት ውስጥ ይመደባል፤ ተደጋጋሚ ቁጥርን የሚከላከል ልዩ ገደብ ይኖራል።

## 3. የገንዘብ እና የውጭ ገንዘብ ዝግጅት

- የገንዘብ መጠን በNUMERIC(18,2) ወይም ከምንዛሬው አሃዝ ትክክለኛነት ጋር በሚስማማ ትክክለኛ የዲሲማል አይነት ይቀመጣል።
- የእያንዳንዱ ክፍያ ምንዛሬ በISO 4217 ኮድ ይገለጻል።
- የውጭ ምንዛሬ ድጋፍ ሲነቃ የምንዛሬ መጠን፣ የምንዛሬ ምንጭ እና የተጠቀመበት ጊዜ በተለየ መዝገብ ይያዛሉ።
- የቀድሞ የETB መዝገቦች አይቀየሩም።
- የቪዛ/ማስተርካርድ ወይም ሌላ የክፍያ አገልግሎት አሁን አይገናኝም።

## 4. የደህንነት እና የቁጥጥር መርሆዎች

- የፋይናንስ ሚና ሙሉ የፋይናንስ ስርዓቱን ማየትና በተፈቀደው መሠረት ማስተዳደር ይችላል።
- የክፍያ ማስረጃ ማጽደቅ ከክፍያ መመዝገብ የተለየ የኦዲት ታሪክ ይኖረዋል።
- የተፈጸሙ ክፍያዎችና ደረሰኞች የማይለወጥ ታሪክ ይኖራቸዋል።
- በአንድ ግብይት ውስጥ ክፍያ፣ የፋይናንስ መዝገብ፣ ደረሰኝ እና የማስረጃ ግንኙነት በአንድነት ይፈጸማሉ።
- የውጭ የክፍያ ማጣቀሻ ልዩነት በአቅራቢ/ቻናል ይመዘገባል፤ በዓለም አቀፍ ደረጃ አንድ ማጣቀሻ ብቻ ልዩ ነው ብሎ አይገደብም።

## 5. ከመተግበር በፊት የሚፈለጉ ውሳኔዎች

1. ደረሰኝ ቁጥር በአካዳሚው ሁሉ አንድ ተከታታይ ይሁን ወይስ በዓመት/ቅርንጫፍ ይለይ?
2. አንድ ተማሪ የአንድ ወር ክፍያን በብዙ ከፊል ክፍያዎች መክፈል ይችል?
3. አንድ የክፍያ ማስረጃ ከአንድ በላይ ወራትን ሊሸፍን ይችል?
4. የክፍያ ማስረጃ ፋይሎች ለምን ያህል ጊዜ ይቀመጡ?

## 6. የሙከራ ደረጃዎች

1. በሙከራ ዳታቤዝ ብቻ ሰንጠረዦቹን መፍጠር።
2. የልዩ መለያዎች፣ የደረሰኝ ተደጋጋሚነት መከላከያ እና የክፍያ ማከፋፈያ ሙከራ።
3. የቀድሞ መዝገቦችን በማይቀይር የማዛመጃ ሪፖርት ማዘጋጀት።
4. የመጠባበቂያ ቅጂ እና መመለስ ሙከራ ከተረጋገጠ በኋላ ብቻ የማሻሻያ ዕቅድ ማቅረብ።

**ማስጠንቀቂያ:** ይህ የውሂብ አወቃቀር ንድፍ ነው፤ የውሂብ ጎታ ማሻሻያ ወይም የክፍያ ሥራ ለውጥ አልተፈጸመም።
