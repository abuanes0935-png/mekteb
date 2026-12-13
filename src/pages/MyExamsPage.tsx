import { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { Card, EmptyState, PageHeader, StatusTag } from '../components/ui.tsx';
import { apiFetch, useToast } from '../lib/api.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { isValidRole } from '../shared/roles.ts';
import type { Course, Exam, ExamResult, Student } from '../shared/types.ts';

export function MyExamsPage() {
  const { role } = useParams<{ role: string }>();
  const { t } = useI18n();
  const toast = useToast();

  const activeRole = isValidRole(role) ? role : 'student';
  const [exams, setExams] = useState<Exam[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [student, setStudent] = useState<Student | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        student: Student | null;
        exams: Exam[];
        results: ExamResult[];
        courses: Course[];
      }>('/api/my-exams', { role: activeRole });
      setStudent(res?.student ?? null);
      setExams(Array.isArray(res?.exams) ? res.exams : []);
      setResults(Array.isArray(res?.results) ? res.results : []);
      setCourses(Array.isArray(res?.courses) ? res.courses : []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeRole, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const courseName = (id: string) => courses.find((c) => c.id === id)?.title ?? '—';

  return (
    <div>
      <PageHeader title={t('myExams')} sub={t('myExamsSub')} />

      {loading ? (
        <Card>
          <EmptyState message="…" />
        </Card>
      ) : !student || exams.length === 0 ? (
        <Card>
          <EmptyState />
        </Card>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">{t('googleNote')}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {exams.map((ex) => {
              const result = results.find((r) => r.exam_id === ex.id);
              const passed = result ? result.score >= ex.pass_mark : false;

              return (
                <Card key={ex.id} className="flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-muted-foreground">{courseName(ex.course_id)}</p>
                        <h2 className="mt-1 text-lg font-semibold text-foreground">{ex.title}</h2>
                      </div>
                      {result ? (
                        <StatusTag status={passed ? 'passed' : 'failed'} />
                      ) : (
                        <StatusTag status="pending" />
                      )}
                    </div>

                    {ex.instructions && (
                      <p className="mt-3 text-sm text-muted-foreground">{ex.instructions}</p>
                    )}

                    <div className="mt-4 flex flex-wrap gap-6 border-t border-border pt-3 text-xs">
                      <div>
                        <span className="text-muted-foreground">{t('totalPoints')}: </span>
                        <span className="font-mono font-semibold tabular-nums">
                          {ex.total_points}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">{t('passMark')}: </span>
                        <span className="font-mono font-semibold tabular-nums">{ex.pass_mark}</span>
                      </div>
                      {result && (
                        <div>
                          <span className="text-muted-foreground">{t('score')}: </span>
                          <span className="font-mono font-semibold tabular-nums text-primary">
                            {result.score} / {ex.total_points}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {ex.form_link && (
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={ex.form_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                      >
                        <ExternalLink className="size-3.5" />
                        {t('openForm')}
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(ex.form_link);
                          toast.success(t('copied'));
                        }}
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
                      >
                        <Copy className="size-3.5" />
                        {t('copyLink')}
                      </button>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
