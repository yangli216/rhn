package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.InpatientOrderSheetPrint;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface InpatientOrderSheetPrintRepository extends JpaRepository<InpatientOrderSheetPrint, Long> {
    List<InpatientOrderSheetPrint> findByTenantIdAndEpisodeIdAndSheetTypeOrderByIdAsc(Long tenantId, Long episodeId, String sheetType);
}
