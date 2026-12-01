import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/form'
import { Dialog } from '@/components/ui/overlay'
import { useI18n } from '@/i18n'
import { useApp } from '@/lib/store'

/**
 * 新建求职者。
 *
 * 只问此刻答得出来的四件事：姓名、期望职位、所在地、补充要求。阈值、语言、
 * 发信配置都留给档案配置弹窗——这个人还没有简历，此刻问工作年限与技能
 * 只能靠猜，填进去就是假数据。
 */
export function NewCandidateDialog({
  open,
  onClose,
  onCreated
}: {
  open: boolean
  onClose: () => void
  /** 建好之后把新 id 交给页面：由页面把简历上传入口对准这个人 */
  onCreated: (id: string) => void
}) {
  const { t } = useI18n()
  const { createCandidate, toast } = useApp()
  const [name, setName] = useState('')
  const [headline, setHeadline] = useState('')
  const [location, setLocation] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const reset = () => {
    setName('')
    setHeadline('')
    setLocation('')
    setNote('')
  }

  const close = () => {
    reset()
    onClose()
  }

  const submit = async () => {
    if (saving) return
    const trimmed = name.trim()
    if (!trimmed) {
      toast(t('candidates.errNameRequired'), 'danger')
      return
    }
    setSaving(true)
    const id = await createCandidate({ name: trimmed, headline, location, note })
    setSaving(false)
    if (!id) {
      toast(t('candidates.errCreateFailed'), 'danger')
      return
    }
    toast(t('candidates.toastCreated', { name: trimmed }), 'success')
    reset()
    onCreated(id)
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      width="md"
      title={t('candidates.newTitle')}
      desc={t('candidates.newDesc')}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" size="sm" disabled={saving} onClick={() => void submit()}>
            {t('candidates.newSubmit')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          {/* 姓名独占一行：它是唯一必填项，和两个选填字段并排会看不出区别 */}
          <Field className="col-span-2" label={t('candidates.fieldName')}>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('candidates.newNamePlaceholder')}
            />
          </Field>
          <Field label={t('candidates.fieldPosition')} hint={t('candidates.newOptional')}>
            <Input value={headline} onChange={(e) => setHeadline(e.target.value)} />
          </Field>
          <Field label={t('candidates.fieldLocation')} hint={t('candidates.newOptional')}>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} />
          </Field>
        </div>

        <Field label={t('candidates.fieldNote')} hint={t('candidates.fieldNoteHint')}>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder={t('candidates.fieldNotePlaceholder')}
          />
        </Field>

        <div className="rounded-md border border-line bg-surface-2/50 px-3 py-2 text-[10.5px] leading-relaxed text-fg-subtle">
          {t('candidates.newNextStep')}
        </div>
      </div>
    </Dialog>
  )
}
