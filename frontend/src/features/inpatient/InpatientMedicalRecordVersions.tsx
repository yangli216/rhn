import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ClinicalDocument } from '../../shared/api/clinicalDocumentsApi'
import { clinicalDocumentSignatureMeaningLabel, clinicalDocumentVersionLabel } from '../../shared/presentation'
import { errorMessage, type RhnApi } from '../../shared/rhnApi'
import { Alert, Button, Dialog, LoadingState } from '../../shared/ui'
import { diffText, hasChanges } from '../../shared/utils/textDiff'
import { formatRecordTime } from './InpatientMedicalRecordCatalog'

/** 版本记录抽屉：版本列表、各版本签名链与相邻版本正文差异。 */
export function InpatientMedicalRecordVersions({ api, document, onClose }: {
  api: RhnApi
  document: ClinicalDocument
  onClose: () => void
}) {
  const [comparedVersion, setComparedVersion] = useState<number>()
  const comparison = useQuery({
    queryKey: ['inpatient-document-comparison', document.id, comparedVersion],
    enabled: Boolean(comparedVersion),
    queryFn: async () => {
      const [before, after] = await Promise.all([
        api.clinicalDocuments.version(document.id, comparedVersion! - 1),
        api.clinicalDocuments.version(document.id, comparedVersion!),
      ])
      const text = (content: Record<string, unknown>) => typeof content.plainText === 'string' ? content.plainText : ''
      return diffText(text(before.content), text(after.content))
    },
  })
  const signaturesOf = (version: number) => (document.signatures ?? []).filter((signature) => signature.version === version)

  return <Dialog title="版本记录" presentation="drawer" description={document.title} onClose={onClose}>
    <div className="inpatient-record-versions">
      {[...document.history].sort((left, right) => right.version - left.version).map((version) => <article key={version.version}>
        <strong>v{version.version} · {clinicalDocumentVersionLabel(version)}</strong>
        <span>{formatRecordTime(version.createdAt)} · {version.createdBy} · {version.changeReason}</span>
        {signaturesOf(version.version).map((signature) => <small key={`${signature.meaning}-${signature.signedBy}`}>
          {clinicalDocumentSignatureMeaningLabel(signature.meaning)} · {signature.signedBy}
          {signature.sdProfessionalTitleText ? `（${signature.sdProfessionalTitleText}）` : ''} · {formatRecordTime(signature.signedAt)}
        </small>)}
        {version.version > 1 && <Button size="sm" variant="text" onClick={() => setComparedVersion(
          comparedVersion === version.version ? undefined : version.version)}>
          {comparedVersion === version.version ? '收起对比' : '对比上一版'}
        </Button>}
        {comparedVersion === version.version && <div className="inpatient-record-comparison" aria-label={`v${comparedVersion} 与上一版的差异`}>
          {comparison.isPending && <LoadingState label="正在对比版本…" />}
          {comparison.error && <Alert>{errorMessage(comparison.error)}</Alert>}
          {comparison.data && (hasChanges(comparison.data)
            ? <p>{comparison.data.map((segment, index) => segment.type === 'add' ? <ins key={index}>{segment.text}</ins>
              : segment.type === 'del' ? <del key={index}>{segment.text}</del> : <span key={index}>{segment.text}</span>)}</p>
            : <p>v{comparedVersion} 与上一版的正文没有差异。</p>)}
        </div>}
      </article>)}
    </div>
  </Dialog>
}
