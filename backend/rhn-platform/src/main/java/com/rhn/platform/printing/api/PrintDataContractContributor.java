package com.rhn.platform.printing.api;

import java.util.List;

/** Business-domain SPI contributing authoritative print contracts without exposing internal entities. */
public interface PrintDataContractContributor {
    List<PrintDataContract> contracts();
}
