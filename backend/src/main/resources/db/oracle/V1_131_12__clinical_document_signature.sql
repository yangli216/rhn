-- 临床文书签名链：书写者签名与上级医师审签各占一行，并快照签名时的职称，支撑住院病历三级审签。
create table RHN_VIS_CLIN_DOC_SIGN (
    ID_CLIN_DOC_SIGN NUMBER(19) not null,
    ID_TNT NUMBER(19) not null,
    ID_CLIN_DOC NUMBER(19) not null,
    CD_VER_NUMBER NUMBER(10) not null,
    SD_SIGN_MEANING VARCHAR2(100 char) not null,
    ID_USER_SIGNED VARCHAR2(100 char) not null,
    ID_PRACT NUMBER(19),
    SD_PROF_TITLE VARCHAR2(64 char),
    DT_SIGNED timestamp with time zone not null,
    ID_CRYPTO_EVID_SIGN NUMBER(19) not null,
    constraint PK_VIS_CLIN_DOC_SIGN primary key (ID_CLIN_DOC_SIGN),
    constraint UK_VIS_CLIN_DOC_SIGN_SIGNER unique (ID_CLIN_DOC, CD_VER_NUMBER, ID_USER_SIGNED),
    constraint FK_VIS_CLIN_DOC_SIGN_DOC foreign key (ID_TNT, ID_CLIN_DOC) references RHN_VIS_CLIN_DOC(ID_TNT, ID_CLIN_DOC)
);
create index IX_VIS_CLIN_DOC_SIGN_DOC on RHN_VIS_CLIN_DOC_SIGN(ID_TNT, ID_CLIN_DOC);

comment on table RHN_VIS_CLIN_DOC_SIGN is '临床文书签名；一行代表一名签署人对一个文书版本的一次签名';
comment on column RHN_VIS_CLIN_DOC_SIGN.ID_CLIN_DOC_SIGN is '临床文书签名主键';
comment on column RHN_VIS_CLIN_DOC_SIGN.ID_TNT is '租户标识';
comment on column RHN_VIS_CLIN_DOC_SIGN.ID_CLIN_DOC is '文书标识';
comment on column RHN_VIS_CLIN_DOC_SIGN.CD_VER_NUMBER is '被签署的文书版本编号';
comment on column RHN_VIS_CLIN_DOC_SIGN.SD_SIGN_MEANING is '签名含义：AUTHOR 书写者签名，ATTENDING_REVIEW 主治医师审签，CHIEF_REVIEW 主任（副主任）医师审签';
comment on column RHN_VIS_CLIN_DOC_SIGN.ID_USER_SIGNED is '签署人标识';
comment on column RHN_VIS_CLIN_DOC_SIGN.ID_PRACT is '签署人执业人员标识';
comment on column RHN_VIS_CLIN_DOC_SIGN.SD_PROF_TITLE is '签名时的职称快照，字典 PRACT_PROF_TITLE';
comment on column RHN_VIS_CLIN_DOC_SIGN.DT_SIGNED is '签署时间';
comment on column RHN_VIS_CLIN_DOC_SIGN.ID_CRYPTO_EVID_SIGN is '签名证据标识';
