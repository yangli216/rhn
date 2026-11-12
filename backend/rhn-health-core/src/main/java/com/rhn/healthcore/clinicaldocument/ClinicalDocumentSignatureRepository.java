package com.rhn.healthcore.clinicaldocument;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

interface ClinicalDocumentSignatureRepository extends JpaRepository<ClinicalDocumentSignature, Long> {
    List<ClinicalDocumentSignature> findByDocumentIdOrderBySignedAtAsc(Long documentId);
}
