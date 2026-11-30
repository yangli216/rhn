package com.rhn.inpatient.infrastructure;

import com.rhn.inpatient.domain.CareEpisodeStatus;
import com.rhn.inpatient.domain.InpatientEpisodeDetail;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface InpatientEpisodeDetailRepository extends JpaRepository<InpatientEpisodeDetail, Long> {
    Optional<InpatientEpisodeDetail> findByEpisodeIdAndTenantId(Long episodeId, Long tenantId);
    List<InpatientEpisodeDetail> findByTenantIdAndEpisodeIdIn(Long tenantId, Collection<Long> episodeIds);

    @Query("""
            select detail.wardLocationId, coalesce(detail.admissionDepartmentId, encounter.departmentId), count(episode.id)
              from CareEpisode episode
              join InpatientEpisodeDetail detail
                on detail.tenantId = episode.tenantId and detail.episodeId = episode.id
              join InpatientEncounter encounter
                on encounter.tenantId = episode.tenantId and encounter.episodeId = episode.id
             where episode.tenantId = :tenantId
               and episode.organizationId = :organizationId
               and episode.episodeType = 'INPATIENT'
               and episode.status in :statuses
               and detail.wardLocationId is not null
             group by detail.wardLocationId, coalesce(detail.admissionDepartmentId, encounter.departmentId)
            """)
    List<Object[]> countActiveInpatientsByWardAndDepartment(
            @Param("tenantId") Long tenantId,
            @Param("organizationId") Long organizationId,
            @Param("statuses") Collection<CareEpisodeStatus> statuses);
}
