import { BookOpen, Clock3 } from 'lucide-react';
import { Card } from '../components/ui.tsx';
import { useI18n } from '../lib/i18n.tsx';

export function LearningContentMaintenancePage() {
  const { lang } = useI18n();
  const isAm = lang === 'am';
  const isAr = lang === 'ar';
  return (
    <div className="mx-auto max-w-3xl py-8">
      <Card className="space-y-4 p-6 text-center sm:p-10">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <BookOpen className="size-7" />
        </span>
        <h1 className="font-display text-xl font-bold text-foreground">
          {isAm ? 'የትምህርት ክፍሉ ለጊዜው በጥገና ላይ ነው' : isAr ? 'قسم التعلّم قيد الصيانة مؤقتًا' : 'Learning section temporarily under maintenance'}
        </h1>
        <p className="mx-auto max-w-xl text-sm leading-7 text-muted-foreground">
          {isAm
            ? 'የተረጋገጡት የመጽሐፍ፣ የድምፅ እና የትምህርት ይዘቶች እስኪመለሱ ድረስ ይህ ክፍል ጊዜያዊ ተዘግቷል። የተሳሳተ ወይም ያልተረጋገጠ ይዘት አንቀርብም።'
            : isAr
            ? 'هذا القسم مغلق مؤقتًا حتى استعادة مواد الدروس والكتاب والصوت الموثوقة. لن نعرض محتوى غير موثّق.'
            : 'This section is temporarily unavailable while verified lesson, book, and audio materials are restored. Unverified content will not be displayed.'}
        </p>
        <div className="inline-flex items-center justify-center gap-2 text-xs font-medium text-muted-foreground">
          <Clock3 className="size-4" />
          {isAm ? 'ጊዜያዊ ጥገና' : isAr ? 'صيانة مؤقتة' : 'Temporary maintenance'}
        </div>
      </Card>
    </div>
  );
}
