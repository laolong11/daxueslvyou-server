<template>
  <div class="admin-page">
    <div v-if="!adminToken" class="login-wrap">
      <el-card class="login-card">
        <template #header>
          <div class="login-brand">
            <img class="brand-logo" :src="appIcon" alt="app icon" />
            <div class="login-title">管理员登录</div>
          </div>
        </template>
        <el-form :model="loginForm" label-width="70px" @submit.prevent>
          <el-form-item label="账号">
            <el-input v-model="loginForm.username" placeholder="请输入管理员账号" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="loginForm.password" type="password" show-password placeholder="请输入密码" />
          </el-form-item>
          <el-button type="primary" class="full-btn" :loading="loginLoading" @click="handleAdminLogin">登录</el-button>
        </el-form>
      </el-card>
    </div>

    <div v-else class="dashboard-wrap">
      <el-page-header content="旅游后台管理台" @back="logout">
        <template #content>
          <div class="header-brand">
            <img class="header-logo" :src="appIcon" alt="app icon" />
            <span>旅游后台管理台</span>
          </div>
        </template>
        <template #extra>
          <el-tag type="success">{{ adminInfo.nickname || adminInfo.username }}</el-tag>
          <el-button link type="primary" @click="loadOverview">刷新统计</el-button>
          <el-button link type="danger" @click="logout">退出</el-button>
        </template>
      </el-page-header>

      <div class="overview-grid">
        <el-card class="overview-card">
          <template #header><div class="overview-card__title">用户总量</div></template>
          <div class="overview-card__value">{{ overview.users.total }}</div>
        </el-card>

        <el-card class="overview-card">
          <template #header><div class="overview-card__title">拼团审核</div></template>
          <div class="overview-card__value">{{ overview.groups.total }}</div>
          <div class="overview-card__meta">待审核 {{ overview.groups.pending }} / 已通过 {{ overview.groups.approved }} / 已驳回 {{ overview.groups.rejected }}</div>
        </el-card>

        <el-card class="overview-card">
          <template #header><div class="overview-card__title">攻略审核</div></template>
          <div class="overview-card__value">{{ overview.guides.total }}</div>
          <div class="overview-card__meta">待审核 {{ overview.guides.pending }} / 已通过 {{ overview.guides.approved }} / 已驳回 {{ overview.guides.rejected }}</div>
        </el-card>
      </div>

      <el-tabs v-model="activeTab" class="main-tabs" tab-position="left" @tab-change="handleTabChange">
        <el-tab-pane label="用户管理" name="users">
          <div class="toolbar">
            <el-input v-model="userQuery.keyword" placeholder="按昵称或openid搜索" clearable class="tool-input" @keyup.enter="loadUsers" />
            <el-button type="primary" @click="loadUsers">查询</el-button>
          </div>
          <el-table :data="users" border stripe>
            <el-table-column prop="id" label="用户ID" width="300" />
            <el-table-column prop="nickname" label="昵称" min-width="140" />
            <el-table-column prop="wx_openid" label="OpenID" min-width="260" />
            <el-table-column label="学校" min-width="180">
              <template #default="scope">{{ getSchoolName(scope.row.school) }}</template>
            </el-table-column>
            <el-table-column prop="group_count" label="拼团数" width="100" />
            <el-table-column prop="guide_count" label="攻略数" width="100" />
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="scope"><el-button link type="primary" @click="openUserDetail(scope.row.id)">查看</el-button></template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="userQuery.total" :page-size="userQuery.pageSize" :current-page="userQuery.page" @current-change="onUserPageChange" />
        </el-tab-pane>

        <el-tab-pane label="拼团管理" name="groups">
          <div class="toolbar">
            <el-input v-model="groupQuery.keyword" placeholder="按发布者/ID/目的地/内容搜索" clearable class="tool-input" @keyup.enter="loadGroups" />
            <el-radio-group v-model="groupStatusTab" @change="onGroupStatusTabChange">
              <el-radio-button value="all">全部</el-radio-button>
              <el-radio-button value="pending">待审核</el-radio-button>
              <el-radio-button value="approved">已通过</el-radio-button>
              <el-radio-button value="rejected">已驳回</el-radio-button>
            </el-radio-group>
            <el-button type="primary" @click="loadGroups">查询</el-button>
          </div>
          <el-table :data="groups" border stripe>
            <el-table-column prop="id" label="拼团ID" width="300" />
            <el-table-column prop="leader_nickname" label="发布者" width="140" />
            <el-table-column prop="destination" label="目的地" min-width="160" />
            <el-table-column prop="created_at" label="发布时间" width="160" />
            <el-table-column label="审核状态" width="120" fixed="right">
              <template #default="scope">
                <el-tag :type="auditTagType(scope.row.audit_status)">{{ auditLabel(scope.row.audit_status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="scope"><el-button link type="primary" @click="openGroupDetail(scope.row.id, 'view')">查看</el-button></template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="groupQuery.total" :page-size="groupQuery.pageSize" :current-page="groupQuery.page" @current-change="onGroupPageChange" />
        </el-tab-pane>

        <el-tab-pane label="攻略管理" name="guides">
          <div class="toolbar">
            <el-input v-model="guideQuery.keyword" placeholder="按发布者/ID/标题/目的地/内容搜索" clearable class="tool-input" @keyup.enter="loadGuides" />
            <el-radio-group v-model="guideStatusTab" @change="onGuideStatusTabChange">
              <el-radio-button value="all">全部</el-radio-button>
              <el-radio-button value="pending">待审核</el-radio-button>
              <el-radio-button value="approved">已通过</el-radio-button>
              <el-radio-button value="rejected">已驳回</el-radio-button>
            </el-radio-group>
            <el-button type="primary" @click="loadGuides">查询</el-button>
          </div>
          <el-table :data="guides" border stripe>
            <el-table-column prop="id" label="攻略ID" width="300" />
            <el-table-column prop="author_nickname" label="发布者" width="140" />
            <el-table-column prop="title" label="标题" min-width="180" />
            <el-table-column prop="destination" label="目的地" min-width="140" />
            <el-table-column prop="created_at" label="发布时间" width="160" />
            <el-table-column label="审核状态" width="120" fixed="right">
              <template #default="scope">
                <el-tag :type="auditTagType(scope.row.audit_status)">{{ auditLabel(scope.row.audit_status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="scope"><el-button link type="primary" @click="openGuideDetail(scope.row.id, 'view')">查看</el-button></template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="guideQuery.total" :page-size="guideQuery.pageSize" :current-page="guideQuery.page" @current-change="onGuidePageChange" />
        </el-tab-pane>

        <el-tab-pane label="内容审核" name="reviews">
          <el-tabs v-model="reviewTab" class="review-tabs">
            <el-tab-pane label="拼团审核" name="group-review">
              <div class="toolbar">
                <el-input v-model="reviewGroupQuery.keyword" placeholder="按发布者/ID/目的地/内容搜索待审核拼团" clearable class="tool-input" @keyup.enter="loadReviewGroups" />
                <el-button type="primary" @click="loadReviewGroups">查询</el-button>
              </div>
              <el-table :data="reviewGroups" border stripe>
                <el-table-column prop="id" label="拼团ID" width="300" />
                <el-table-column prop="leader_nickname" label="发布者" width="140" />
                <el-table-column prop="destination" label="目的地" min-width="160" />
                <el-table-column prop="created_at" label="发布时间" width="160" />
                <el-table-column label="状态" width="100" fixed="right"><template #default><el-tag type="warning">待审核</el-tag></template></el-table-column>
                <el-table-column label="操作" width="120" fixed="right"><template #default="scope"><el-button link type="primary" @click="openGroupDetail(scope.row.id, 'review')">去审核</el-button></template></el-table-column>
              </el-table>
              <el-pagination class="pager" layout="total, prev, pager, next" :total="reviewGroupQuery.total" :page-size="reviewGroupQuery.pageSize" :current-page="reviewGroupQuery.page" @current-change="onReviewGroupPageChange" />
            </el-tab-pane>

            <el-tab-pane label="攻略审核" name="guide-review">
              <div class="toolbar">
                <el-input v-model="reviewGuideQuery.keyword" placeholder="按发布者/ID/标题/目的地/内容搜索待审核攻略" clearable class="tool-input" @keyup.enter="loadReviewGuides" />
                <el-button type="primary" @click="loadReviewGuides">查询</el-button>
              </div>
              <el-table :data="reviewGuides" border stripe>
                <el-table-column prop="id" label="攻略ID" width="300" />
                <el-table-column prop="author_nickname" label="发布者" width="140" />
                <el-table-column prop="title" label="标题" min-width="180" />
                <el-table-column prop="destination" label="目的地" min-width="140" />
                <el-table-column prop="created_at" label="发布时间" width="160" />
                <el-table-column label="状态" width="100" fixed="right"><template #default><el-tag type="warning">待审核</el-tag></template></el-table-column>
                <el-table-column label="操作" width="120" fixed="right"><template #default="scope"><el-button link type="primary" @click="openGuideDetail(scope.row.id, 'review')">去审核</el-button></template></el-table-column>
              </el-table>
              <el-pagination class="pager" layout="total, prev, pager, next" :total="reviewGuideQuery.total" :page-size="reviewGuideQuery.pageSize" :current-page="reviewGuideQuery.page" @current-change="onReviewGuidePageChange" />
            </el-tab-pane>
          </el-tabs>
        </el-tab-pane>

        <el-tab-pane label="入团管理" name="join-requests">
          <div class="toolbar">
            <el-input v-model="officialJoinQuery.keyword" placeholder="按申请ID/拼团ID/用户ID/openid/昵称搜索" clearable class="tool-input" @keyup.enter="loadOfficialJoinRequests" />
            <el-radio-group v-model="officialJoinStatusTab" @change="onOfficialJoinStatusTabChange">
              <el-radio-button value="all">全部</el-radio-button>
              <el-radio-button value="pending">待处理</el-radio-button>
              <el-radio-button value="approved">已同意</el-radio-button>
              <el-radio-button value="rejected">已拒绝</el-radio-button>
            </el-radio-group>
            <el-button type="primary" @click="loadOfficialJoinRequests">查询</el-button>
          </div>
          <el-table :data="officialJoinRequests" border stripe>
            <el-table-column prop="request_id" label="申请ID" width="280" />
            <el-table-column prop="group_id" label="拼团ID" width="280" />
            <el-table-column prop="user_id" label="用户ID" width="280" />
            <el-table-column prop="user_openid" label="OpenID" min-width="220" />
            <el-table-column prop="user_nickname" label="昵称" width="120" />
            <el-table-column prop="apply_time" label="申请时间" width="170" />
            <el-table-column label="审核状态" width="100" fixed="right">
              <template #default="scope">
                <el-tag :type="scope.row.apply_status === 'approved' ? 'success' : (scope.row.apply_status === 'rejected' ? 'danger' : 'warning')">
                  {{ scope.row.apply_status === 'approved' ? '已同意' : (scope.row.apply_status === 'rejected' ? '已拒绝' : '待处理') }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="250" fixed="right">
              <template #default="scope">
                <el-button link type="primary" @click="openGroupDetail(scope.row.group_id, 'view')">查看</el-button>
                <el-button link type="success" :disabled="scope.row.apply_status !== 'pending'" @click="reviewOfficialJoin(scope.row, 'approve')">同意入团</el-button>
                <el-button link type="danger" :disabled="scope.row.apply_status !== 'pending'" @click="reviewOfficialJoin(scope.row, 'reject')">拒绝入团</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="officialJoinQuery.total" :page-size="officialJoinQuery.pageSize" :current-page="officialJoinQuery.page" @current-change="onOfficialJoinPageChange" />
        </el-tab-pane>

        <el-tab-pane label="发布管理" name="publish">
          <el-tabs v-model="publishTab" class="review-tabs">
            <el-tab-pane label="发布拼团" name="publish-group">
              <el-form ref="publishGroupFormRef" :model="publishGroupForm" :rules="publishGroupRules" label-width="88px" class="publish-form">
                <el-form-item label="目的地" prop="destination">
                  <el-cascader
                    v-model="publishGroupDestinationValue"
                    :options="destinationOptions"
                    :props="destinationProps"
                    clearable
                    filterable
                    placeholder="请选择目的地"
                    @change="onPublishGroupDestinationChange"
                  />
                </el-form-item>
                <el-form-item label="联系方式" prop="contact"><el-input v-model="publishGroupForm.contact" placeholder="例如 微信" /></el-form-item>
                <el-form-item label="出发日期" prop="date">
                  <el-date-picker v-model="publishGroupForm.date" type="date" value-format="YYYY-MM-DD" placeholder="选择出发日期" :disabled-date="disablePastDate" />
                </el-form-item>
                <el-form-item label="出发时间" prop="departureTime">
                  <el-time-picker v-model="publishGroupForm.departureTime" value-format="HH:mm" format="HH:mm" placeholder="选择出发时间" />
                </el-form-item>
                <el-form-item label="截止时间" prop="expireAt">
                  <el-date-picker v-model="publishGroupForm.expireAt" type="datetime" value-format="YYYY-MM-DD HH:mm:ss" placeholder="选择截止时间" :disabled-date="disableExpireDate" />
                </el-form-item>
                <el-form-item label="人数"><el-input-number v-model="publishGroupForm.maxPeople" :min="2" :max="20" /></el-form-item>
                <el-form-item label="行程" prop="plan"><el-input v-model="publishGroupForm.plan" type="textarea" :rows="4" maxlength="500" show-word-limit /></el-form-item>
                <el-form-item label="上传图片">
                  <el-upload
                    list-type="picture-card"
                    accept="image/*"
                    :file-list="publishGroupCachedFiles"
                    :http-request="uploadGroupImageToCache"
                    :on-remove="onGroupUploadRemove"
                    :on-preview="onUploadPreview"
                  >
                    <el-icon><Plus /></el-icon>
                  </el-upload>
                </el-form-item>
                <el-button type="primary" :loading="publishGroupLoading" @click="publishGroup">发布拼团</el-button>
              </el-form>
            </el-tab-pane>

            <el-tab-pane label="发布攻略" name="publish-guide">
              <el-form ref="publishGuideFormRef" :model="publishGuideForm" :rules="publishGuideRules" label-width="88px" class="publish-form">
                <el-form-item label="标题" prop="title"><el-input v-model="publishGuideForm.title" maxlength="60" show-word-limit /></el-form-item>
                <el-form-item label="目的地" prop="destination">
                  <el-cascader
                    v-model="publishGuideDestinationValue"
                    :options="destinationOptions"
                    :props="destinationProps"
                    clearable
                    filterable
                    placeholder="请选择目的地"
                    @change="onPublishGuideDestinationChange"
                  />
                </el-form-item>
                <el-form-item label="路线" prop="route"><el-input v-model="publishGuideForm.route" type="textarea" :rows="3" /></el-form-item>
                <el-form-item label="内容" prop="summary"><el-input v-model="publishGuideForm.summary" type="textarea" :rows="4" maxlength="500" show-word-limit /></el-form-item>
                <el-form-item label="上传图片">
                  <el-upload
                    list-type="picture-card"
                    accept="image/*"
                    :file-list="publishGuideCachedFiles"
                    :http-request="uploadGuideImageToCache"
                    :on-remove="onGuideUploadRemove"
                    :on-preview="onUploadPreview"
                  >
                    <el-icon><Plus /></el-icon>
                  </el-upload>
                </el-form-item>
                <el-button type="primary" :loading="publishGuideLoading" @click="publishGuide">发布攻略</el-button>
              </el-form>
            </el-tab-pane>
          </el-tabs>
        </el-tab-pane>

        <el-tab-pane label="官方发布" name="official">
          <div class="toolbar">
            <el-input v-model="officialQuery.keyword" placeholder="按ID/标题/目的地搜索" clearable class="tool-input" @keyup.enter="loadOfficialPosts" />
            <el-button type="primary" @click="loadOfficialPosts">查询</el-button>
          </div>
          <el-table :data="officialPosts" border stripe>
            <el-table-column prop="id" label="内容ID" width="300" />
            <el-table-column prop="post_type" label="类型" width="90">
              <template #default="scope">{{ scope.row.post_type === 'group' ? '拼团' : '攻略' }}</template>
            </el-table-column>
            <el-table-column prop="title" label="标题" min-width="200">
              <template #default="scope">{{ scope.row.title || scope.row.destination }}</template>
            </el-table-column>
            <el-table-column prop="destination" label="目的地" min-width="150" />
            <el-table-column prop="created_at" label="发布时间" width="160" />
            <el-table-column label="审核状态" width="120" fixed="right">
              <template #default="scope">
                <el-tag :type="auditTagType(scope.row.audit_status)">{{ auditLabel(scope.row.audit_status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="220" fixed="right">
              <template #default="scope">
                <el-button link type="primary" @click="openOfficialView(scope.row)">查看</el-button>
                <el-button link type="primary" @click="openOfficialEdit(scope.row)">编辑</el-button>
                <el-button link type="danger" @click="removeOfficial(scope.row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="officialQuery.total" :page-size="officialQuery.pageSize" :current-page="officialQuery.page" @current-change="onOfficialPageChange" />
        </el-tab-pane>

        <el-tab-pane label="通知管理" name="notices">
          <div class="toolbar">
            <el-input v-model="noticeQuery.keyword" placeholder="按标题或内容搜索通知" clearable class="tool-input" @keyup.enter="loadNotices" />
            <el-button type="primary" @click="loadNotices">查询</el-button>
          </div>
          <el-card class="notice-create-card">
            <el-form :model="noticeForm" label-width="70px">
              <el-form-item label="标题"><el-input v-model="noticeForm.title" maxlength="10" show-word-limit /></el-form-item>
              <el-form-item label="内容"><el-input v-model="noticeForm.content" type="textarea" :rows="3" maxlength="50" show-word-limit /></el-form-item>
              <el-button type="primary" :loading="noticeCreating" @click="createNotice">发布通知</el-button>
            </el-form>
          </el-card>
          <el-table :data="notices" border stripe>
            <el-table-column prop="id" label="通知ID" width="300" />
            <el-table-column prop="title" label="标题" min-width="180" />
            <el-table-column prop="content" label="内容" min-width="320" show-overflow-tooltip />
            <el-table-column prop="admin_nickname" label="发布人" width="140" />
            <el-table-column prop="created_at" label="发布时间" width="180" />
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="scope"><el-button link type="danger" @click="removeNotice(scope.row.id)">删除</el-button></template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="noticeQuery.total" :page-size="noticeQuery.pageSize" :current-page="noticeQuery.page" @current-change="onNoticePageChange" />
        </el-tab-pane>

        <el-tab-pane label="广告管理" name="ads">
          <div class="toolbar">
            <el-input v-model="adQuery.keyword" placeholder="按标题或内容搜索广告" clearable class="tool-input" @keyup.enter="loadAds" />
            <el-button type="primary" @click="loadAds">查询</el-button>
          </div>
          <el-card class="notice-create-card">
            <el-form :model="adForm" label-width="70px">
              <el-form-item label="标题"><el-input v-model="adForm.title" maxlength="10" show-word-limit /></el-form-item>
              <el-form-item label="内容"><el-input v-model="adForm.content" type="textarea" :rows="3" maxlength="50" show-word-limit /></el-form-item>
              <el-form-item label="图片">
                <el-upload
                  list-type="picture-card"
                  accept="image/*"
                  :limit="1"
                  :file-list="adCachedFiles"
                  :http-request="uploadAdImageToCache"
                  :on-remove="onAdUploadRemove"
                  :on-preview="onUploadPreview"
                >
                  <el-icon><Plus /></el-icon>
                </el-upload>
              </el-form-item>
              <el-button type="primary" :loading="adCreating" @click="createAd">发布广告</el-button>
            </el-form>
          </el-card>
          <el-table :data="ads" border stripe>
            <el-table-column prop="id" label="广告ID" width="300" />
            <el-table-column prop="title" label="标题" width="120" />
            <el-table-column prop="content" label="内容" min-width="240" show-overflow-tooltip />
            <el-table-column label="图片" width="120">
              <template #default="scope">
                <el-image
                  class="ad-cover"
                  :src="resolveImageUrl(scope.row.image)"
                  :preview-src-list="[resolveImageUrl(scope.row.image)]"
                  fit="cover"
                  preview-teleported
                />
              </template>
            </el-table-column>
            <el-table-column prop="admin_nickname" label="发布人" width="120" />
            <el-table-column prop="created_at" label="发布时间" width="160" />
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="scope"><el-button link type="danger" @click="removeAd(scope.row.id)">删除</el-button></template>
            </el-table-column>
          </el-table>
          <el-pagination class="pager" layout="total, prev, pager, next" :total="adQuery.total" :page-size="adQuery.pageSize" :current-page="adQuery.page" @current-change="onAdPageChange" />
        </el-tab-pane>
      </el-tabs>
    </div>

    <el-drawer v-model="userDrawer.visible" size="42%" title="用户详情" destroy-on-close>
      <template v-if="userDrawer.data">
        <div class="user-detail-header">
          <el-avatar :size="72" :src="resolveImageUrl(userDrawer.data.avatar) || appIcon">
            <img :src="appIcon" alt="avatar fallback" />
          </el-avatar>
          <div class="user-detail-header__meta">
            <div class="user-detail-header__name">{{ userDrawer.data.nickname || '未设置昵称' }}</div>
            <div class="user-detail-header__sub">用户ID：{{ userDrawer.data.id }}</div>
          </div>
        </div>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="用户ID">{{ userDrawer.data.id }}</el-descriptions-item>
          <el-descriptions-item label="昵称">{{ userDrawer.data.nickname || '未设置' }}</el-descriptions-item>
          <el-descriptions-item label="头像">
            <el-avatar :size="56" :src="resolveImageUrl(userDrawer.data.avatar) || appIcon">
              <img :src="appIcon" alt="avatar fallback" />
            </el-avatar>
          </el-descriptions-item>
          <el-descriptions-item label="OpenID">{{ userDrawer.data.wx_openid || '未绑定' }}</el-descriptions-item>
          <el-descriptions-item label="UnionID">{{ userDrawer.data.wx_unionid || '未绑定' }}</el-descriptions-item>
          <el-descriptions-item label="学校名称">{{ getSchoolName(userDrawer.data.school) }}</el-descriptions-item>
          <el-descriptions-item label="学校地区">{{ getSchoolField(userDrawer.data.school, 'locationText') || '-' }}</el-descriptions-item>
          <el-descriptions-item label="学校地址">{{ getSchoolField(userDrawer.data.school, 'address') || '-' }}</el-descriptions-item>
          <el-descriptions-item label="学校坐标">
            <template v-if="getSchoolField(userDrawer.data.school, 'lat') !== '' || getSchoolField(userDrawer.data.school, 'lng') !== ''">
              {{ getSchoolField(userDrawer.data.school, 'lat') || '-' }}, {{ getSchoolField(userDrawer.data.school, 'lng') || '-' }}
            </template>
            <template v-else>-</template>
          </el-descriptions-item>
 
          <el-descriptions-item label="拼团数">{{ userDrawer.data.group_count ?? 0 }}</el-descriptions-item>
          <el-descriptions-item label="攻略数">{{ userDrawer.data.guide_count ?? 0 }}</el-descriptions-item>
          <el-descriptions-item label="注册时间">{{ userDrawer.data.created_at || '-' }}</el-descriptions-item>
          <el-descriptions-item label="更新时间">{{ userDrawer.data.updated_at || '-' }}</el-descriptions-item>
        </el-descriptions>
      </template>
    </el-drawer>

    <el-drawer v-model="groupDrawer.visible" size="42%" title="拼团详情" destroy-on-close>
      <template v-if="groupDrawer.data">
        <el-descriptions :column="1" border >
          <el-descriptions-item label="拼团ID">{{ groupDrawer.data.id }}</el-descriptions-item>
          <el-descriptions-item label="发布者">{{ groupDrawer.data.leader_nickname }}</el-descriptions-item>
          <el-descriptions-item label="目的地">{{ groupDrawer.data.destination }}</el-descriptions-item>
          <el-descriptions-item label="联系方式">{{ groupDrawer.data.contact || '未填写' }}</el-descriptions-item>
          <el-descriptions-item label="行程内容">{{ groupDrawer.data.plan }}</el-descriptions-item>
          <el-descriptions-item label="审核状态">{{ auditLabel(groupDrawer.data.audit_status) }}</el-descriptions-item>
          <el-descriptions-item label="审核备注">{{ groupDrawer.data.audit_remark || '无' }}</el-descriptions-item>
        </el-descriptions>
        <div v-if="Array.isArray(groupDrawer.data.members) && groupDrawer.data.members.length" class="drawer-member-wrap">
          <div class="drawer-member-header">
            <div class="drawer-member-title">拼团成员（{{ groupDrawer.data.members.length }}）</div>
            <el-button
              v-if="groupDrawer.data.is_official"
              type="danger"
              plain
              size="small"
              :disabled="String(groupDrawer.data.status || '') !== '招募中'"
              @click="openOfficialKickDialog"
            >
              管理成员
            </el-button>
          </div>
          <div class="drawer-member-grid">
            <div v-for="item in groupDrawer.data.members" :key="`${groupDrawer.data.id}-member-${item.user_id}`" class="drawer-member-item">
              <el-avatar :size="40" :src="resolveImageUrl(item.avatar) || appIcon">
                {{ (item.nickname || '用户').slice(0, 1) }}
              </el-avatar>
              <div class="drawer-member-main">
                <div class="drawer-member-name">{{ item.nickname || '用户' }}</div>
                <div class="drawer-member-meta">{{ item.joined_at || '-' }}</div>
              </div>
              <el-tag :type="item.role === 'leader' ? 'primary' : 'info'" size="small">{{ item.role === 'leader' ? '发起人' : '团员' }}</el-tag>
            </div>
          </div>
        </div>
        <el-input v-if="groupDrawer.mode === 'review'" v-model="groupDrawer.remark" class="remark-input" type="textarea" :rows="3" placeholder="驳回/删除必须填写原因" />
        <div class="drawer-image-title">拼团图片</div>
        <el-carousel v-if="groupDrawer.data.images && groupDrawer.data.images.length" height="320px" :autoplay="false" indicator-position="outside" class="drawer-carousel">
          <el-carousel-item v-for="(img, idx) in groupDrawer.data.images" :key="`${groupDrawer.data.id}-img-${idx}`">
            <el-image class="drawer-carousel-image" :src="resolveImageUrl(img)" fit="contain" :preview-src-list="groupDrawer.data.images.map(resolveImageUrl)" :initial-index="idx" preview-teleported />
          </el-carousel-item>
        </el-carousel>
        <el-empty v-else description="暂无图片" :image-size="90" />
        <div v-if="groupDrawer.mode === 'review'" class="drawer-actions">
          <el-button type="success" @click="reviewGroup('approve')">审核通过</el-button>
          <el-button type="warning" @click="reviewGroup('reject')">驳回</el-button>
        </div>
      </template>
    </el-drawer>

    <el-drawer v-model="guideDrawer.visible" size="42%" title="攻略详情" destroy-on-close>
      <template v-if="guideDrawer.data">
        <el-descriptions :column="1" border>
          <el-descriptions-item label="攻略ID">{{ guideDrawer.data.id }}</el-descriptions-item>
          <el-descriptions-item label="发布者">{{ guideDrawer.data.author_nickname }}</el-descriptions-item>
          <el-descriptions-item label="标题">{{ guideDrawer.data.title }}</el-descriptions-item>
          <el-descriptions-item label="目的地">{{ guideDrawer.data.destination }}</el-descriptions-item>
          <el-descriptions-item label="路线">{{ guideDrawer.data.route }}</el-descriptions-item>
          <el-descriptions-item label="内容">{{ guideDrawer.data.summary }}</el-descriptions-item>
          <el-descriptions-item label="审核状态">{{ auditLabel(guideDrawer.data.audit_status) }}</el-descriptions-item>
          <el-descriptions-item label="审核备注">{{ guideDrawer.data.audit_remark || '无' }}</el-descriptions-item>
        </el-descriptions>
        <el-input v-if="guideDrawer.mode === 'review'" v-model="guideDrawer.remark" class="remark-input" type="textarea" :rows="3" placeholder="驳回/删除必须填写原因" />
        <div class="drawer-image-title">攻略图片</div>
        <el-carousel v-if="guideDrawer.data.images && guideDrawer.data.images.length" height="320px" :autoplay="false" indicator-position="outside" class="drawer-carousel">
          <el-carousel-item v-for="(img, idx) in guideDrawer.data.images" :key="`${guideDrawer.data.id}-img-${idx}`">
            <el-image class="drawer-carousel-image" :src="resolveImageUrl(img)" fit="contain" :preview-src-list="guideDrawer.data.images.map(resolveImageUrl)" :initial-index="idx" preview-teleported />
          </el-carousel-item>
        </el-carousel>
        <el-empty v-else description="暂无图片" :image-size="90" />
        <div v-if="guideDrawer.mode === 'review'" class="drawer-actions">
          <el-button type="success" @click="reviewGuide('approve')">审核通过</el-button>
          <el-button type="warning" @click="reviewGuide('reject')">驳回</el-button>
        </div>
      </template>
    </el-drawer>

    <el-drawer v-model="officialGroupEditDrawer.visible" size="46%" title="官方拼团编辑" destroy-on-close @closed="resetOfficialGroupEditState">
      <el-form ref="officialGroupEditFormRef" :model="officialGroupEditForm" :rules="publishGroupRules" label-width="88px" class="drawer-edit-form">
        <el-form-item label="目的地" prop="destination">
          <el-cascader
            v-model="officialGroupDestinationValue"
            :options="destinationOptions"
            :props="destinationProps"
            clearable
            filterable
            placeholder="请选择目的地"
            @change="onOfficialGroupDestinationChange"
          />
          <div v-if="!officialGroupDestinationValue.length && officialGroupEditForm.destination" class="destination-fallback-tip">
            当前目的地：{{ officialGroupEditForm.destination }}
          </div>
        </el-form-item>
        <el-form-item label="联系方式" prop="contact"><el-input v-model="officialGroupEditForm.contact" placeholder="例如 微信" /></el-form-item>
        <el-form-item label="出发日期" prop="date">
          <el-date-picker v-model="officialGroupEditForm.date" type="date" value-format="YYYY-MM-DD" placeholder="选择出发日期" :disabled-date="disablePastDate" />
        </el-form-item>
        <el-form-item label="出发时间" prop="departureTime">
          <el-time-picker v-model="officialGroupEditForm.departureTime" value-format="HH:mm" format="HH:mm" placeholder="选择出发时间" />
        </el-form-item>
        <el-form-item label="截止时间" prop="expireAt">
          <el-date-picker v-model="officialGroupEditForm.expireAt" type="datetime" value-format="YYYY-MM-DD HH:mm:ss" placeholder="选择截止时间" :disabled-date="disableOfficialGroupExpireDate" />
        </el-form-item>
        <el-form-item label="人数"><el-input-number v-model="officialGroupEditForm.maxPeople" :min="2" :max="20" /></el-form-item>
        <el-form-item label="行程" prop="plan"><el-input v-model="officialGroupEditForm.plan" type="textarea" :rows="4" maxlength="500" show-word-limit /></el-form-item>
        <el-form-item label="上传图片">
          <el-upload
            list-type="picture-card"
            accept="image/*"
            :file-list="officialGroupEditFiles"
            :http-request="uploadOfficialGroupImageToCache"
            :on-remove="onOfficialGroupUploadRemove"
            :on-preview="onUploadPreview"
          >
            <el-icon><Plus /></el-icon>
          </el-upload>
        </el-form-item>
      </el-form>
      <div class="drawer-actions">
        <el-button type="primary" :loading="officialGroupEditLoading" @click="saveOfficialGroup">保存并发布</el-button>
      </div>
    </el-drawer>

    <el-drawer v-model="officialGuideEditDrawer.visible" size="46%" title="官方攻略编辑" destroy-on-close @closed="resetOfficialGuideEditState">
      <el-form ref="officialGuideEditFormRef" :model="officialGuideEditForm" :rules="publishGuideRules" label-width="88px" class="drawer-edit-form">
        <el-form-item label="标题" prop="title"><el-input v-model="officialGuideEditForm.title" maxlength="60" show-word-limit /></el-form-item>
        <el-form-item label="目的地" prop="destination">
          <el-cascader
            v-model="officialGuideDestinationValue"
            :options="destinationOptions"
            :props="destinationProps"
            clearable
            filterable
            placeholder="请选择目的地"
            @change="onOfficialGuideDestinationChange"
          />
          <div v-if="!officialGuideDestinationValue.length && officialGuideEditForm.destination" class="destination-fallback-tip">
            当前目的地：{{ officialGuideEditForm.destination }}
          </div>
        </el-form-item>
        <el-form-item label="路线" prop="route"><el-input v-model="officialGuideEditForm.route" type="textarea" :rows="3" /></el-form-item>
        <el-form-item label="内容" prop="summary"><el-input v-model="officialGuideEditForm.summary" type="textarea" :rows="4" maxlength="500" show-word-limit /></el-form-item>
        <el-form-item label="上传图片">
          <el-upload
            list-type="picture-card"
            accept="image/*"
            :file-list="officialGuideEditFiles"
            :http-request="uploadOfficialGuideImageToCache"
            :on-remove="onOfficialGuideUploadRemove"
            :on-preview="onUploadPreview"
          >
            <el-icon><Plus /></el-icon>
          </el-upload>
        </el-form-item>
      </el-form>
      <div class="drawer-actions">
        <el-button type="primary" :loading="officialGuideEditLoading" @click="saveOfficialGuide">保存并发布</el-button>
      </div>
    </el-drawer>

    <el-dialog v-model="uploadPreviewVisible" title="图片预览" width="480px" append-to-body>
      <img v-if="uploadPreviewUrl" :src="uploadPreviewUrl" alt="preview" class="upload-preview-image" />
    </el-dialog>

    <el-dialog v-model="officialKickDialog.visible" title="批量踢出团员" width="560px" append-to-body>
      <template v-if="officialKickDialog.candidates.length">
        <el-checkbox
          v-model="officialKickDialog.checkAll"
          :indeterminate="officialKickDialog.indeterminate"
          @change="onOfficialKickCheckAllChange"
        >
          全选
        </el-checkbox>
        <el-checkbox-group v-model="officialKickDialog.selectedUserIds" class="official-kick-list" @change="onOfficialKickSelectionChange">
          <el-checkbox
            v-for="item in officialKickDialog.candidates"
            :key="`kick-${item.user_id}`"
            :label="item.user_id"
            class="official-kick-item"
          >
            <el-avatar :size="36" :src="resolveImageUrl(item.avatar) || appIcon">
              {{ (item.nickname || '用户').slice(0, 1) }}
            </el-avatar>
            <span class="official-kick-name">{{ item.nickname || '用户' }}</span>
          </el-checkbox>
        </el-checkbox-group>
      </template>
      <el-empty v-else description="暂无可管理团员" :image-size="80" />
      <template #footer>
        <el-button @click="closeOfficialKickDialog">取消</el-button>
        <el-button
          type="danger"
          :loading="officialKickDialog.loading"
          :disabled="!officialKickDialog.selectedUserIds.length"
          @click="submitOfficialKickMembers"
        >
          踢出所选团员
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus } from '@element-plus/icons-vue';
import appIcon from './static/app_icon.png';
import { areaList, useCascaderAreaData } from './data/data.js';

const adminToken = ref(localStorage.getItem('admin_token') || '');
const adminInfo = reactive(JSON.parse(localStorage.getItem('admin_info') || '{}'));

const ADMIN_TAB_STORAGE_KEY = 'admin_active_tab';
const ADMIN_REVIEW_TAB_STORAGE_KEY = 'admin_review_tab';
const ADMIN_PUBLISH_TAB_STORAGE_KEY = 'admin_publish_tab';
const ADMIN_GROUP_STATUS_STORAGE_KEY = 'admin_group_status_tab';
const ADMIN_GUIDE_STATUS_STORAGE_KEY = 'admin_guide_status_tab';
const ADMIN_JOIN_STATUS_STORAGE_KEY = 'admin_join_status_tab';
const ADMIN_USER_QUERY_STORAGE_KEY = 'admin_user_query';
const ADMIN_GROUP_QUERY_STORAGE_KEY = 'admin_group_query';
const ADMIN_REVIEW_GROUP_QUERY_STORAGE_KEY = 'admin_review_group_query';
const ADMIN_GUIDE_QUERY_STORAGE_KEY = 'admin_guide_query';
const ADMIN_REVIEW_GUIDE_QUERY_STORAGE_KEY = 'admin_review_guide_query';
const ADMIN_NOTICE_QUERY_STORAGE_KEY = 'admin_notice_query';
const ADMIN_AD_QUERY_STORAGE_KEY = 'admin_ad_query';
const ADMIN_OFFICIAL_QUERY_STORAGE_KEY = 'admin_official_query';
const ADMIN_JOIN_QUERY_STORAGE_KEY = 'admin_join_query';

const MAIN_TAB_NAMES = ['users', 'groups', 'guides', 'reviews', 'join-requests', 'publish', 'official', 'notices', 'ads'];
const REVIEW_TAB_NAMES = ['group-review', 'guide-review'];
const PUBLISH_TAB_NAMES = ['publish-group', 'publish-guide'];
const STATUS_TAB_NAMES = ['all', 'pending', 'approved', 'rejected'];

function getStoredTabValue(key, allowedValues, fallback) {
  const value = localStorage.getItem(key) || '';
  return allowedValues.includes(value) ? value : fallback;
}

function getStoredQueryState(key, defaults) {
  const raw = localStorage.getItem(key) || '';
  if (!raw) return { ...defaults };
  try {
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...(parsed && typeof parsed === 'object' ? parsed : {})
    };
  } catch {
    return { ...defaults };
  }
}

function watchQueryState(storageKey, query, fields) {
  watch(
    () => fields.reduce((result, field) => {
      result[field] = query[field];
      return result;
    }, {}),
    (value) => {
      localStorage.setItem(storageKey, JSON.stringify(value));
    },
    { deep: true }
  );
}

const activeTab = ref(getStoredTabValue(ADMIN_TAB_STORAGE_KEY, MAIN_TAB_NAMES, 'users'));
const reviewTab = ref(getStoredTabValue(ADMIN_REVIEW_TAB_STORAGE_KEY, REVIEW_TAB_NAMES, 'group-review'));
const publishTab = ref(getStoredTabValue(ADMIN_PUBLISH_TAB_STORAGE_KEY, PUBLISH_TAB_NAMES, 'publish-group'));

const loginForm = reactive({ username: '', password: '' });
const loginLoading = ref(false);

const overview = reactive({
  users: { total: 0 },
  groups: { total: 0, pending: 0, approved: 0, rejected: 0 },
  guides: { total: 0, pending: 0, approved: 0, rejected: 0 }
});

const users = ref([]);
const userQuery = reactive({ ...getStoredQueryState(ADMIN_USER_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0 });
const userDrawer = reactive({ visible: false, data: null });

const groups = ref([]);
const groupQuery = reactive({ ...getStoredQueryState(ADMIN_GROUP_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0, auditStatus: '' });
const groupStatusTab = ref(getStoredTabValue(ADMIN_GROUP_STATUS_STORAGE_KEY, STATUS_TAB_NAMES, 'all'));
const groupDrawer = reactive({ visible: false, data: null, remark: '', mode: 'view' });
const officialKickDialog = reactive({
  visible: false,
  loading: false,
  candidates: [],
  selectedUserIds: [],
  checkAll: false,
  indeterminate: false
});
const officialGroupEditDrawer = reactive({ visible: false, id: '' });
const officialGroupEditLoading = ref(false);
const officialGroupEditFormRef = ref(null);
const officialGroupDestinationValue = ref([]);
const officialGroupEditFiles = ref([]);
const officialGroupEditForm = reactive({
  destination: '',
  contact: '',
  date: '',
  departureTime: '',
  expireAt: '',
  maxPeople: 4,
  plan: ''
});

const reviewGroups = ref([]);
const reviewGroupQuery = reactive({ ...getStoredQueryState(ADMIN_REVIEW_GROUP_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0, auditStatus: 'pending' });

const guides = ref([]);
const guideQuery = reactive({ ...getStoredQueryState(ADMIN_GUIDE_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0, auditStatus: '' });
const guideStatusTab = ref(getStoredTabValue(ADMIN_GUIDE_STATUS_STORAGE_KEY, STATUS_TAB_NAMES, 'all'));
const guideDrawer = reactive({ visible: false, data: null, remark: '', mode: 'view' });
const officialGuideEditDrawer = reactive({ visible: false, id: '' });
const officialGuideEditLoading = ref(false);
const officialGuideEditFormRef = ref(null);
const officialGuideDestinationValue = ref([]);
const officialGuideEditFiles = ref([]);
const officialGuideEditForm = reactive({
  title: '',
  destination: '',
  route: '',
  summary: ''
});

const reviewGuides = ref([]);
const reviewGuideQuery = reactive({ ...getStoredQueryState(ADMIN_REVIEW_GUIDE_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0, auditStatus: 'pending' });

const publishGroupLoading = ref(false);
const publishGuideLoading = ref(false);
const destinationOptions = ref([]);
const destinationProps = {
  value: 'value',
  label: 'text',
  children: 'children',
  emitPath: true,
  checkStrictly: false
};
const publishGroupDestinationValue = ref([]);
const publishGuideDestinationValue = ref([]);
const publishGroupCachedFiles = ref([]);
const publishGuideCachedFiles = ref([]);
const adCachedFiles = ref([]);
const publishGroupFormRef = ref(null);
const publishGuideFormRef = ref(null);
const uploadPreviewVisible = ref(false);
const uploadPreviewUrl = ref('');
const publishGroupForm = reactive({
  destination: '',
  contact: '',
  date: '',
  departureTime: '',
  expireAt: '',
  maxPeople: 4,
  plan: ''
});
const publishGuideForm = reactive({
  title: '',
  destination: '',
  route: '',
  summary: ''
});
const publishGroupRules = {
  destination: [{ required: true, message: '请输入目的地', trigger: 'blur' }],
  contact: [{ required: true, message: '请输入联系方式', trigger: 'blur' }],
  date: [{ required: true, message: '请选择出发日期', trigger: 'change' }],
  departureTime: [{ required: true, message: '请选择出发时间', trigger: 'change' }],
  expireAt: [{ required: true, message: '请选择截止时间', trigger: 'change' }],
  plan: [{ required: true, message: '请输入行程内容', trigger: 'blur' }]
};
const publishGuideRules = {
  title: [{ required: true, message: '请输入标题', trigger: 'blur' }],
  destination: [{ required: true, message: '请输入目的地', trigger: 'blur' }],
  route: [{ required: true, message: '请输入路线', trigger: 'blur' }],
  summary: [{ required: true, message: '请输入内容', trigger: 'blur' }]
};

const notices = ref([]);
const noticeQuery = reactive({ ...getStoredQueryState(ADMIN_NOTICE_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0 });
const noticeForm = reactive({ title: '', content: '' });
const noticeCreating = ref(false);
const ads = ref([]);
const adQuery = reactive({ ...getStoredQueryState(ADMIN_AD_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0 });
const adForm = reactive({ title: '', content: '' });
const adCreating = ref(false);
const officialPosts = ref([]);
const officialQuery = reactive({ ...getStoredQueryState(ADMIN_OFFICIAL_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0 });
const officialJoinRequests = ref([]);
const officialJoinQuery = reactive({ ...getStoredQueryState(ADMIN_JOIN_QUERY_STORAGE_KEY, { page: 1, pageSize: 10, keyword: '' }), total: 0, applyStatus: '' });
const officialJoinStatusTab = ref(getStoredTabValue(ADMIN_JOIN_STATUS_STORAGE_KEY, STATUS_TAB_NAMES, 'all'));

groupQuery.auditStatus = groupStatusTab.value === 'all' ? '' : groupStatusTab.value;
guideQuery.auditStatus = guideStatusTab.value === 'all' ? '' : guideStatusTab.value;
officialJoinQuery.applyStatus = officialJoinStatusTab.value === 'all' ? '' : officialJoinStatusTab.value;

watch(activeTab, (value) => {
  localStorage.setItem(ADMIN_TAB_STORAGE_KEY, value);
});

watch(reviewTab, (value) => {
  localStorage.setItem(ADMIN_REVIEW_TAB_STORAGE_KEY, value);
});

watch(publishTab, (value) => {
  localStorage.setItem(ADMIN_PUBLISH_TAB_STORAGE_KEY, value);
});

watch(groupStatusTab, (value) => {
  localStorage.setItem(ADMIN_GROUP_STATUS_STORAGE_KEY, value);
});

watch(guideStatusTab, (value) => {
  localStorage.setItem(ADMIN_GUIDE_STATUS_STORAGE_KEY, value);
});

watch(officialJoinStatusTab, (value) => {
  localStorage.setItem(ADMIN_JOIN_STATUS_STORAGE_KEY, value);
});

watchQueryState(ADMIN_USER_QUERY_STORAGE_KEY, userQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_GROUP_QUERY_STORAGE_KEY, groupQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_REVIEW_GROUP_QUERY_STORAGE_KEY, reviewGroupQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_GUIDE_QUERY_STORAGE_KEY, guideQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_REVIEW_GUIDE_QUERY_STORAGE_KEY, reviewGuideQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_NOTICE_QUERY_STORAGE_KEY, noticeQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_AD_QUERY_STORAGE_KEY, adQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_OFFICIAL_QUERY_STORAGE_KEY, officialQuery, ['page', 'pageSize', 'keyword']);
watchQueryState(ADMIN_JOIN_QUERY_STORAGE_KEY, officialJoinQuery, ['page', 'pageSize', 'keyword']);

function parseImages(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseSchoolValue(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') {
    return raw;
  }
  const text = String(raw).trim();
  if (!text) return null;
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    try {
      return JSON.parse(text);
    } catch {
      return { name: text, displayText: text };
    }
  }
  return { name: text, displayText: text };
}

function getSchoolName(raw) {
  const school = parseSchoolValue(raw);
  if (!school) return '未填写';
  return school.displayText || school.name || '未填写';
}

function getSchoolField(raw, field) {
  const school = parseSchoolValue(raw);
  if (!school || !field) return '';
  const value = school[field];
  if (value === null || value === undefined) return '';
  return String(value);
}

function getSchoolJson(raw) {
  const school = parseSchoolValue(raw);
  if (!school) return '未填写';
  try {
    return JSON.stringify(school, null, 2);
  } catch {
    return String(raw || '');
  }
}

function parseImagesInput(raw) {
  if (!raw) return [];
  const text = String(raw).trim();
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
}

function buildDestinationOptionsFromAreaList(areaList = {}) {
  const provinceList = areaList.province_list || {};
  const cityList = areaList.city_list || {};
  const provinceCodes = Object.keys(provinceList).sort();
  return provinceCodes.map((provinceCode) => {
    const prefix = String(provinceCode).slice(0, 2);
    const children = Object.keys(cityList)
      .filter((cityCode) => String(cityCode).slice(0, 2) === prefix)
      .sort((a, b) => String(a).localeCompare(String(b)))
      .map((cityCode) => ({
        value: String(cityCode),
        text: cityList[cityCode]
      }));
    return {
      value: String(provinceCode),
      text: provinceList[provinceCode],
      children
    };
  }).filter((item) => Array.isArray(item.children) && item.children.length > 0);
}

function setupDestinationOptions() {
  if (typeof useCascaderAreaData === 'function') {
    const list = useCascaderAreaData();
    if (Array.isArray(list) && list.length) {
      destinationOptions.value = list;
      return;
    }
  }
  destinationOptions.value = buildDestinationOptionsFromAreaList(areaList || {});
}

function findLabelsByValues(options = [], values = []) {
  const labels = [];
  let currentList = options;
  values.forEach((value) => {
    const current = (currentList || []).find((item) => String(item.value) === String(value));
    if (current) {
      labels.push(current.text || current.label || '');
      currentList = current.children || [];
    }
  });
  return labels.filter(Boolean);
}

function findValuesByLabels(options = [], labels = []) {
  if (!Array.isArray(labels) || !labels.length) return [];
  const values = [];
  let currentList = options;
  for (const label of labels) {
    const current = (currentList || []).find((item) => String(item.text || item.label || '') === String(label));
    if (!current) break;
    values.push(current.value);
    currentList = current.children || [];
  }
  return values;
}

function normalizeAreaLabel(label) {
  return String(label || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/(特别行政区|自治区|自治州|地区|盟|省|市|州|县|区)$/g, '');
}

function parseDestinationToCascaderValue(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const labels = raw.split(/\s+/).filter(Boolean).slice(0, 2);
  const strict = findValuesByLabels(destinationOptions.value, labels);
  if (strict.length === 2) return strict;

  const normalizedRaw = normalizeAreaLabel(raw);
  for (const province of destinationOptions.value || []) {
    const provinceLabel = normalizeAreaLabel(province.text || province.label || '');
    if (!provinceLabel || !normalizedRaw.includes(provinceLabel)) {
      continue;
    }
    for (const city of province.children || []) {
      const cityLabel = normalizeAreaLabel(city.text || city.label || '');
      if (cityLabel && normalizedRaw.includes(cityLabel)) {
        return [province.value, city.value];
      }
    }
  }
  return [];
}

function onPublishGroupDestinationChange(values) {
  const labels = findLabelsByValues(destinationOptions.value, values || []);
  publishGroupForm.destination = labels.slice(0, 2).join(' ');
}

function onPublishGuideDestinationChange(values) {
  const labels = findLabelsByValues(destinationOptions.value, values || []);
  publishGuideForm.destination = labels.slice(0, 2).join(' ');
}

function onOfficialGroupDestinationChange(values) {
  const labels = findLabelsByValues(destinationOptions.value, values || []);
  officialGroupEditForm.destination = labels.slice(0, 2).join(' ');
}

function onOfficialGuideDestinationChange(values) {
  const labels = findLabelsByValues(destinationOptions.value, values || []);
  officialGuideEditForm.destination = labels.slice(0, 2).join(' ');
}

function normalizeDetail(data) {
  return {
    ...(data || {}),
    images: parseImages(data && data.images)
  };
}

function resolveImageUrl(value) {
  if (!value) return '';
  if (/^https?:\/\//i.test(value) || /^data:/i.test(value) || /^blob:/i.test(value) || value.startsWith('/')) {
    return value;
  }
  return `/${value}`;
}

function auditLabel(value) {
  const map = { pending: '待审核', approved: '已通过', rejected: '已驳回' };
  return map[value] || value || '-';
}

function auditTagType(value) {
  if (value === 'approved') return 'success';
  if (value === 'rejected') return 'warning';
  return 'info';
}

function toQueryString(params) {
  const query = new URLSearchParams();
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value !== '' && value !== undefined && value !== null) {
      query.set(key, String(value));
    }
  });
  return query.toString();
}

async function requestAdmin(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (adminToken.value) {
    headers.Authorization = `Bearer ${adminToken.value}`;
  }
  const response = await fetch(`/api/admin${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json();
  if (!response.ok || data.ok === false) {
    const error = new Error(data.message || '请求失败');
    error.code = data.code || '';
    error.data = data;
    throw error;
  }
  return data;
}

async function requestOssPolicy(dir = 'admin/publish/') {
  const response = await fetch(`/api/oss/policy?${new URLSearchParams({ dir }).toString()}`);
  const data = await response.json();
  if (!response.ok || data.ok === false) {
    throw new Error(data.message || '获取 OSS 策略失败');
  }
  return data;
}

function createLocalUploadFile(file) {
  return {
    name: file.name || 'image',
    url: URL.createObjectURL(file),
    uid: file.uid || `${Date.now()}_${Math.random().toString(16).slice(2)}`,
    raw: file,
    local: true
  };
}

function revokeLocalUploadFile(file) {
  if (file && file.local && file.url && /^blob:/i.test(file.url)) {
    URL.revokeObjectURL(file.url);
  }
}

function removeLocalUpload(list, file) {
  const next = [];
  list.value.forEach((item) => {
    const same = (item.uid && file.uid && String(item.uid) === String(file.uid)) || (item.url && file.url && item.url === file.url);
    if (same) {
      revokeLocalUploadFile(item);
      return;
    }
    next.push(item);
  });
  list.value = next;
}

function buildExistingFileList(images = [], id = '') {
  return parseImages(images).map((img, index) => ({
    name: `image-${index + 1}`,
    url: resolveImageUrl(img),
    sourceUrl: img,
    uid: `existing-${id}-${index}`,
    local: false
  }));
}

function clearLocalUploadList(list) {
  list.value.forEach(revokeLocalUploadFile);
  list.value = [];
}

function normalizeDateTimeInput(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.replace('T', ' ').replace('Z', '').slice(0, 19);
}

async function buildUploadImagesFromFiles(fileList, dir) {
  const images = [];
  for (const item of fileList || []) {
    if (item.raw) {
      images.push(await uploadBrowserFileToOss(item.raw, dir));
      continue;
    }
    const keepUrl = String(item.sourceUrl || item.url || '').trim();
    if (keepUrl) {
      images.push(keepUrl);
    }
  }
  return images;
}

async function uploadBrowserFileToOss(file, dir) {
  const policy = await requestOssPolicy(dir);
  const ext = (file.name && file.name.includes('.')) ? `.${file.name.split('.').pop()}` : '.jpg';
  const key = `${policy.dir}${Date.now()}_${Math.floor(Math.random() * 10000)}${ext.toLowerCase()}`;
  const formData = new FormData();
  formData.append('key', key);
  formData.append('policy', policy.policy);
  formData.append('OSSAccessKeyId', policy.accessId);
  formData.append('signature', policy.signature);
  formData.append('success_action_status', '200');
  formData.append('file', file);
  const response = await fetch(policy.host, {
    method: 'POST',
    body: formData
  });
  if (!response.ok) {
    throw new Error('上传到 OSS 失败');
  }
  return `${policy.host}/${key}`;
}

async function uploadGroupImageToCache(option) {
  try {
    const file = createLocalUploadFile(option.file);
    publishGroupCachedFiles.value.push(file);
    option.onSuccess(file);
  } catch (error) {
    option.onError(error);
    ElMessage.error(error.message || '上传失败');
  }
}

async function uploadGuideImageToCache(option) {
  try {
    const file = createLocalUploadFile(option.file);
    publishGuideCachedFiles.value.push(file);
    option.onSuccess(file);
  } catch (error) {
    option.onError(error);
    ElMessage.error(error.message || '上传失败');
  }
}

async function removeGroupCachedImage(file) {
  removeLocalUpload(publishGroupCachedFiles, file);
}

async function removeGuideCachedImage(file) {
  removeLocalUpload(publishGuideCachedFiles, file);
}

async function onGroupUploadRemove(file) {
  await removeGroupCachedImage(file);
}

async function onGuideUploadRemove(file) {
  await removeGuideCachedImage(file);
}

function onUploadPreview(file) {
  const src = resolveImageUrl(file.url || '');
  if (!src) return;
  uploadPreviewUrl.value = src;
  uploadPreviewVisible.value = true;
}

function disablePastDate(time) {
  const target = new Date(time).getTime();
  const now = Date.now() - 24 * 60 * 60 * 1000;
  return target < now;
}

function disableExpireDate(time) {
  if (!publishGroupForm.date) return true;
  const departureLimit = new Date(`${publishGroupForm.date} ${publishGroupForm.departureTime || '00:00'}:00`).getTime() - 1000;
  if (Number.isNaN(departureLimit)) return true;
  return new Date(time).getTime() > departureLimit;
}

function disableOfficialGroupExpireDate(time) {
  if (!officialGroupEditForm.date) return true;
  const departureLimit = new Date(`${officialGroupEditForm.date} ${officialGroupEditForm.departureTime || '00:00'}:00`).getTime() - 1000;
  if (Number.isNaN(departureLimit)) return true;
  return new Date(time).getTime() > departureLimit;
}

function disableDrawerExpireDate(time) {
  const date = groupDrawer?.data?.travel_date;
  const departureTime = groupDrawer?.data?.departure_time || '00:00';
  if (!date) return true;
  const departureLimit = new Date(`${date} ${departureTime}:00`).getTime() - 1000;
  if (Number.isNaN(departureLimit)) return true;
  return new Date(time).getTime() > departureLimit;
}

function getGroupScheduleError(date, departureTime, expireAt) {
  if (!date || !departureTime || !expireAt) {
    return '请补全出发日期、出发时间和截止时间';
  }
  const departureTs = new Date(`${date} ${departureTime}:00`).getTime();
  const expireTs = new Date(String(expireAt)).getTime();
  if (Number.isNaN(departureTs) || Number.isNaN(expireTs)) {
    return '时间格式无效';
  }
  const now = Date.now();
  if (departureTs - now < 24 * 60 * 60 * 1000) {
    return '出发时间需晚于当前时间';
  }
  if (expireTs >= departureTs) {
    return '截止时间需早于出发时间';
  }
  return '';
}

async function handleAdminLogin() {
  if (!loginForm.username || !loginForm.password) {
    ElMessage.warning('请填写账号和密码');
    return;
  }
  loginLoading.value = true;
  try {
    const data = await requestAdmin('/login', {
      method: 'POST',
      body: { username: loginForm.username, password: loginForm.password }
    });
    adminToken.value = data.token;
    localStorage.setItem('admin_token', data.token);
    localStorage.setItem('admin_info', JSON.stringify(data.admin || {}));
    Object.assign(adminInfo, data.admin || {});
    ElMessage.success('登录成功');
    await loadOverview();
    await loadUsers();
  } catch (error) {
    ElMessage.error(error.message || '登录失败');
  } finally {
    loginLoading.value = false;
  }
}

function logout() {
  adminToken.value = '';
  Object.keys(adminInfo).forEach((key) => delete adminInfo[key]);
  localStorage.removeItem('admin_token');
  localStorage.removeItem('admin_info');
}

async function loadOverview() {
  const data = await requestAdmin('/overview');
  Object.assign(overview.users, data.users || {});
  Object.assign(overview.groups, data.groups || {});
  Object.assign(overview.guides, data.guides || {});
}

async function loadUsers() {
  const data = await requestAdmin(`/users?${toQueryString(userQuery)}`);
  users.value = data.list || [];
  userQuery.total = Number(data.total || 0);
}

async function openUserDetail(id) {
  if (!id) return;
  const data = await requestAdmin(`/users/${id}`);
  userDrawer.data = data || null;
  userDrawer.visible = true;
}

async function loadGroups() {
  const data = await requestAdmin(`/groups?${toQueryString(groupQuery)}`);
  groups.value = data.list || [];
  groupQuery.total = Number(data.total || 0);
}

async function loadReviewGroups() {
  const data = await requestAdmin(`/groups?${toQueryString(reviewGroupQuery)}`);
  reviewGroups.value = data.list || [];
  reviewGroupQuery.total = Number(data.total || 0);
}

async function loadGuides() {
  const data = await requestAdmin(`/guides?${toQueryString(guideQuery)}`);
  guides.value = data.list || [];
  guideQuery.total = Number(data.total || 0);
}

async function loadReviewGuides() {
  const data = await requestAdmin(`/guides?${toQueryString(reviewGuideQuery)}`);
  reviewGuides.value = data.list || [];
  reviewGuideQuery.total = Number(data.total || 0);
}

async function loadNotices() {
  const data = await requestAdmin(`/notices?${toQueryString(noticeQuery)}`);
  notices.value = data.list || [];
  noticeQuery.total = Number(data.total || 0);
}

async function loadOfficialPosts() {
  const data = await requestAdmin(`/official-posts?${toQueryString(officialQuery)}`);
  officialPosts.value = data.list || [];
  officialQuery.total = Number(data.total || 0);
}

async function loadAds() {
  const data = await requestAdmin(`/ads?${toQueryString(adQuery)}`);
  ads.value = data.list || [];
  adQuery.total = Number(data.total || 0);
}

async function loadOfficialJoinRequests() {
  const data = await requestAdmin(`/official-group-applications?${toQueryString(officialJoinQuery)}`);
  officialJoinRequests.value = data.list || [];
  officialJoinQuery.total = Number(data.total || 0);
}

async function openGroupDetail(id, mode = 'view') {
  const data = await requestAdmin(`/groups/${id}`);
  groupDrawer.data = normalizeDetail(data);
  groupDrawer.remark = '';
  groupDrawer.mode = mode;
  closeOfficialKickDialog();
  groupDrawer.visible = true;
}

function openOfficialKickDialog() {
  const group = groupDrawer.data || {};
  if (!group || !group.id) return;
  if (!group.is_official) {
    ElMessage.warning('仅官方拼团支持该操作');
    return;
  }
  if (String(group.status || '') !== '招募中') {
    ElMessage.warning('当前状态不可踢出团员');
    return;
  }
  const members = Array.isArray(group.members) ? group.members : [];
  const candidates = members.filter((item) => String(item.role || '') !== 'leader');
  officialKickDialog.candidates = candidates;
  officialKickDialog.selectedUserIds = [];
  officialKickDialog.checkAll = false;
  officialKickDialog.indeterminate = false;
  officialKickDialog.visible = true;
}

function closeOfficialKickDialog() {
  officialKickDialog.visible = false;
  officialKickDialog.loading = false;
  officialKickDialog.candidates = [];
  officialKickDialog.selectedUserIds = [];
  officialKickDialog.checkAll = false;
  officialKickDialog.indeterminate = false;
}

function onOfficialKickCheckAllChange(value) {
  const checked = Boolean(value);
  officialKickDialog.selectedUserIds = checked
    ? officialKickDialog.candidates.map((item) => String(item.user_id || '')).filter(Boolean)
    : [];
  officialKickDialog.indeterminate = false;
}

function onOfficialKickSelectionChange(values) {
  const total = officialKickDialog.candidates.length;
  const selectedCount = Array.isArray(values) ? values.length : 0;
  officialKickDialog.checkAll = total > 0 && selectedCount === total;
  officialKickDialog.indeterminate = selectedCount > 0 && selectedCount < total;
}

async function submitOfficialKickMembers() {
  const group = groupDrawer.data || {};
  const selected = Array.isArray(officialKickDialog.selectedUserIds)
    ? officialKickDialog.selectedUserIds.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  if (!group.id || !selected.length) {
    ElMessage.warning('请先选择要踢出的团员');
    return;
  }
  try {
    const confirmed = await ElMessageBox.confirm(
      `确认踢出已选中的 ${selected.length} 名团员吗？`,
      '批量踢人确认',
      {
        confirmButtonText: '确认踢出',
        cancelButtonText: '取消',
        type: 'warning'
      }
    ).then(() => true).catch(() => false);
    if (!confirmed) return;
    officialKickDialog.loading = true;
    await requestAdmin(`/groups/${group.id}/kick-members`, {
      method: 'POST',
      body: { memberUserIds: selected }
    });
    ElMessage.success('已踢出所选团员');
    await Promise.all([
      openGroupDetail(group.id, groupDrawer.mode || 'view'),
      loadGroups(),
      loadOfficialPosts(),
      loadOfficialJoinRequests(),
      loadOverview()
    ]);
    closeOfficialKickDialog();
  } catch (error) {
    ElMessage.error(error.message || '踢人失败');
  } finally {
    officialKickDialog.loading = false;
  }
}

async function openGuideDetail(id, mode = 'view') {
  const data = await requestAdmin(`/guides/${id}`);
  guideDrawer.data = normalizeDetail(data);
  guideDrawer.remark = '';
  guideDrawer.mode = mode;
  guideDrawer.visible = true;
}

function ensureRemarkIfNeeded(action, remark) {
  if (action === 'reject' && !String(remark || '').trim()) {
    throw new Error('驳回必须填写原因');
  }
}

async function reviewGroup(action) {
  if (!groupDrawer.data) return;
  try {
    ensureRemarkIfNeeded(action, groupDrawer.remark);
    await requestAdmin(`/groups/${groupDrawer.data.id}/review`, {
      method: 'POST',
      body: { action, remark: groupDrawer.remark }
    });
    ElMessage.success('拼团审核已更新');
    groupDrawer.visible = false;
    await Promise.all([loadOverview(), loadGroups(), loadReviewGroups()]);
  } catch (error) {
    ElMessage.error(error.message || '操作失败');
  }
}

async function reviewGuide(action) {
  if (!guideDrawer.data) return;
  try {
    ensureRemarkIfNeeded(action, guideDrawer.remark);
    await requestAdmin(`/guides/${guideDrawer.data.id}/review`, {
      method: 'POST',
      body: { action, remark: guideDrawer.remark }
    });
    ElMessage.success('攻略审核已更新');
    guideDrawer.visible = false;
    await Promise.all([loadOverview(), loadGuides(), loadReviewGuides()]);
  } catch (error) {
    ElMessage.error(error.message || '操作失败');
  }
}

async function publishGroup() {
  try {
    if (!publishGroupFormRef.value) return;
    await publishGroupFormRef.value.validate();
    const scheduleError = getGroupScheduleError(
      publishGroupForm.date,
      publishGroupForm.departureTime,
      publishGroupForm.expireAt
    );
    if (scheduleError) {
      throw new Error(scheduleError);
    }
    publishGroupLoading.value = true;
    const localFiles = publishGroupCachedFiles.value.map((item) => item.raw).filter(Boolean);
    if (!localFiles.length) {
      throw new Error('请至少上传一张图片');
    }
    const images = [];
    for (const file of localFiles) {
      images.push(await uploadBrowserFileToOss(file, 'admin/publish/group/'));
    }
    await requestAdmin('/groups/publish', {
      method: 'POST',
      body: {
        destination: publishGroupForm.destination,
        contact: publishGroupForm.contact,
        date: publishGroupForm.date,
        departureTime: publishGroupForm.departureTime,
        expireAt: publishGroupForm.expireAt,
        maxPeople: publishGroupForm.maxPeople,
        plan: publishGroupForm.plan,
        images,
        cacheImageKeys: []
      }
    });
    ElMessage.success('拼团发布成功');
    Object.assign(publishGroupForm, {
      destination: '',
      contact: '',
      date: '',
      departureTime: '',
      expireAt: '',
      maxPeople: 4,
      plan: ''
    });
    publishGroupDestinationValue.value = [];
    publishGroupCachedFiles.value.forEach(revokeLocalUploadFile);
    publishGroupCachedFiles.value = [];
    await Promise.all([loadGroups(), loadOverview()]);
  } catch (error) {
    ElMessage.error(error.message || '发布失败');
  } finally {
    publishGroupLoading.value = false;
  }
}

async function publishGuide() {
  try {
    if (!publishGuideFormRef.value) return;
    await publishGuideFormRef.value.validate();
    publishGuideLoading.value = true;
    const localFiles = publishGuideCachedFiles.value.map((item) => item.raw).filter(Boolean);
    if (!localFiles.length) {
      throw new Error('请至少上传一张图片');
    }
    const images = [];
    for (const file of localFiles) {
      images.push(await uploadBrowserFileToOss(file, 'admin/publish/guide/'));
    }
    await requestAdmin('/guides/publish', {
      method: 'POST',
      body: {
        title: publishGuideForm.title,
        destination: publishGuideForm.destination,
        route: publishGuideForm.route,
        summary: publishGuideForm.summary,
        images,
        cacheImageKeys: []
      }
    });
    ElMessage.success('攻略发布成功');
    Object.assign(publishGuideForm, {
      title: '',
      destination: '',
      route: '',
      summary: ''
    });
    publishGuideDestinationValue.value = [];
    publishGuideCachedFiles.value.forEach(revokeLocalUploadFile);
    publishGuideCachedFiles.value = [];
    await Promise.all([loadGuides(), loadOverview()]);
  } catch (error) {
    ElMessage.error(error.message || '发布失败');
  } finally {
    publishGuideLoading.value = false;
  }
}

async function createNotice() {
  if (!noticeForm.title.trim() || !noticeForm.content.trim()) {
    ElMessage.warning('请填写通知标题和内容');
    return;
  }
  try {
    noticeCreating.value = true;
    await requestAdmin('/notices', {
      method: 'POST',
      body: {
        title: noticeForm.title,
        content: noticeForm.content
      }
    });
    ElMessage.success('通知已发布');
    noticeForm.title = '';
    noticeForm.content = '';
    noticeQuery.page = 1;
    await loadNotices();
  } catch (error) {
    ElMessage.error(error.message || '通知发布失败');
  } finally {
    noticeCreating.value = false;
  }
}

async function removeNotice(id) {
  try {
    await ElMessageBox.confirm('删除后将不再作为首页最新通知展示，确认删除？', '删除通知', {
      confirmButtonText: '确认',
      cancelButtonText: '取消',
      type: 'warning'
    });
    await requestAdmin(`/notices/${id}`, { method: 'DELETE' });
    ElMessage.success('通知已删除');
    await loadNotices();
  } catch (error) {
    if (error === 'cancel') return;
    ElMessage.error(error.message || '删除失败');
  }
}

async function uploadAdImageToCache(option) {
  try {
    adCachedFiles.value.forEach(revokeLocalUploadFile);
    const file = createLocalUploadFile(option.file);
    adCachedFiles.value = [file];
    option.onSuccess(file);
  } catch (error) {
    option.onError(error);
    ElMessage.error(error.message || '上传失败');
  }
}

async function onAdUploadRemove(file) {
  revokeLocalUploadFile(file);
  adCachedFiles.value = [];
}

async function createAd() {
  if (!adForm.title.trim() || !adForm.content.trim()) {
    ElMessage.warning('请填写广告标题和内容');
    return;
  }
  if (!adCachedFiles.value.length) {
    ElMessage.warning('请上传广告图片');
    return;
  }
  try {
    adCreating.value = true;
    const latestAds = await requestAdmin(`/ads?${toQueryString({ page: 1, pageSize: 1 })}`);
    const existingAd = Array.isArray(latestAds.list) && latestAds.list.length ? latestAds.list[0] : null;
    if (existingAd) {
      const confirmed = await ElMessageBox.confirm(
        `当前已有广告${existingAd.title ? `（${existingAd.title}）` : ''}，发布新广告将删除当前广告，是否继续？`,
        '广告替换确认',
        {
          confirmButtonText: '删除并发布',
          cancelButtonText: '取消',
          type: 'warning'
        }
      ).then(() => true).catch(() => false);
      if (!confirmed) {
        return;
      }
      await requestAdmin(`/ads/${existingAd.id}`, { method: 'DELETE' });
    }

    const image = await uploadBrowserFileToOss(adCachedFiles.value[0].raw, 'admin/publish/ad/');
    await requestAdmin('/ads', {
      method: 'POST',
      body: {
        title: adForm.title,
        content: adForm.content,
        image,
        cacheImageKeys: []
      }
    });
    ElMessage.success('广告已发布');
    adForm.title = '';
    adForm.content = '';
    adCachedFiles.value.forEach(revokeLocalUploadFile);
    adCachedFiles.value = [];
    adQuery.page = 1;
    await loadAds();
  } catch (error) {
    if (error && error.code === 'AD_ALREADY_EXISTS') {
      ElMessage.warning('当前已有广告，请先删除旧广告再发布');
      return;
    }
    ElMessage.error(error.message || '广告发布失败');
  } finally {
    adCreating.value = false;
  }
}

async function removeAd(id) {
  try {
    await ElMessageBox.confirm('确认删除该广告？', '删除广告', {
      confirmButtonText: '确认',
      cancelButtonText: '取消',
      type: 'warning'
    });
    await requestAdmin(`/ads/${id}`, { method: 'DELETE' });
    ElMessage.success('广告已删除');
    await loadAds();
  } catch (error) {
    if (error === 'cancel') return;
    ElMessage.error(error.message || '删除失败');
  }
}

function onGroupStatusTabChange(value) {
  groupQuery.page = 1;
  groupQuery.auditStatus = value === 'all' ? '' : value;
  loadGroups().catch((error) => ElMessage.error(error.message || '查询失败'));
}

function onGuideStatusTabChange(value) {
  guideQuery.page = 1;
  guideQuery.auditStatus = value === 'all' ? '' : value;
  loadGuides().catch((error) => ElMessage.error(error.message || '查询失败'));
}

function onOfficialJoinStatusTabChange(value) {
  officialJoinQuery.page = 1;
  officialJoinQuery.applyStatus = value === 'all' ? '' : value;
  loadOfficialJoinRequests().catch((error) => ElMessage.error(error.message || '查询失败'));
}

function handleTabChange(name) {
  if (name === 'users') loadUsers().catch((error) => ElMessage.error(error.message || '加载失败'));
  if (name === 'groups') {
    groupQuery.page = 1;
    groupQuery.auditStatus = groupStatusTab.value === 'all' ? '' : groupStatusTab.value;
    loadGroups().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
  if (name === 'guides') {
    guideQuery.page = 1;
    guideQuery.auditStatus = guideStatusTab.value === 'all' ? '' : guideStatusTab.value;
    loadGuides().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
  if (name === 'reviews') {
    loadReviewGroups().catch((error) => ElMessage.error(error.message || '加载失败'));
    loadReviewGuides().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
  if (name === 'notices') {
    loadNotices().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
  if (name === 'official') {
    loadOfficialPosts().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
  if (name === 'ads') {
    loadAds().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
  if (name === 'join-requests') {
    officialJoinQuery.page = 1;
    officialJoinQuery.applyStatus = officialJoinStatusTab.value === 'all' ? '' : officialJoinStatusTab.value;
    loadOfficialJoinRequests().catch((error) => ElMessage.error(error.message || '加载失败'));
  }
}

function loadActiveTabData() {
  handleTabChange(activeTab.value);
}

function onUserPageChange(page) {
  userQuery.page = page;
  loadUsers().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onGroupPageChange(page) {
  groupQuery.page = page;
  loadGroups().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onGuidePageChange(page) {
  guideQuery.page = page;
  loadGuides().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onReviewGroupPageChange(page) {
  reviewGroupQuery.page = page;
  loadReviewGroups().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onReviewGuidePageChange(page) {
  reviewGuideQuery.page = page;
  loadReviewGuides().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onNoticePageChange(page) {
  noticeQuery.page = page;
  loadNotices().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onOfficialPageChange(page) {
  officialQuery.page = page;
  loadOfficialPosts().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onAdPageChange(page) {
  adQuery.page = page;
  loadAds().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

function onOfficialJoinPageChange(page) {
  officialJoinQuery.page = page;
  loadOfficialJoinRequests().catch((error) => ElMessage.error(error.message || '翻页失败'));
}

async function reviewOfficialJoin(row, action) {
  if (!row || !row.request_id) return;
  const isApprove = action === 'approve';
  const actionText = isApprove ? '同意入团' : '拒绝入团';
  try {
    const confirmed = await ElMessageBox.confirm(
      `确认${actionText}该申请吗？`,
      actionText,
      {
        confirmButtonText: '确认',
        cancelButtonText: '取消',
        type: isApprove ? 'success' : 'warning'
      }
    ).then(() => true).catch(() => false);
    if (!confirmed) return;
    await requestAdmin(`/official-group-applications/${row.request_id}/review`, {
      method: 'POST',
      body: {
        action
      }
    });
    ElMessage.success(`${actionText}成功`);
    await Promise.all([loadOfficialJoinRequests(), loadGroups(), loadOverview()]);
  } catch (error) {
    ElMessage.error(error.message || '操作失败');
  }
}

async function openOfficialView(row) {
  if (!row || !row.id) return;
  if (row.post_type === 'group') {
    await openGroupDetail(row.id, 'view');
    return;
  }
  await openGuideDetail(row.id, 'view');
}

async function openOfficialEdit(row) {
  if (!row || !row.id) return;
  if (row.post_type === 'group') {
    const data = normalizeDetail(await requestAdmin(`/groups/${row.id}`));
    resetOfficialGroupEditState();
    officialGroupEditDrawer.id = data.id;
    officialGroupEditForm.destination = String(data.destination || '');
    officialGroupEditForm.contact = String(data.contact || '');
    officialGroupEditForm.date = String(data.travel_date || '').slice(0, 10);
    officialGroupEditForm.departureTime = String(data.departure_time || '');
    officialGroupEditForm.expireAt = normalizeDateTimeInput(data.expire_at);
    officialGroupEditForm.maxPeople = Number(data.max_people || 4);
    officialGroupEditForm.plan = String(data.plan || '');
    officialGroupDestinationValue.value = parseDestinationToCascaderValue(officialGroupEditForm.destination);
    officialGroupEditFiles.value = buildExistingFileList(data.images, data.id);
    officialGroupEditDrawer.visible = true;
    return;
  }
  const data = normalizeDetail(await requestAdmin(`/guides/${row.id}`));
  resetOfficialGuideEditState();
  officialGuideEditDrawer.id = data.id;
  officialGuideEditForm.title = String(data.title || '');
  officialGuideEditForm.destination = String(data.destination || '');
  officialGuideEditForm.route = String(data.route || '');
  officialGuideEditForm.summary = String(data.summary || '');
  officialGuideDestinationValue.value = parseDestinationToCascaderValue(officialGuideEditForm.destination);
  officialGuideEditFiles.value = buildExistingFileList(data.images, data.id);
  officialGuideEditDrawer.visible = true;
}

async function removeOfficial(row) {
  if (!row || !row.id) return;
  const typeText = row.post_type === 'group' ? '拼团' : '攻略';
  try {
    await ElMessageBox.confirm(`确认删除该官方${typeText}？`, `删除${typeText}`, {
      confirmButtonText: '确认',
      cancelButtonText: '取消',
      type: 'warning'
    });
    if (row.post_type === 'group') {
      await requestAdmin(`/groups/${row.id}`, { method: 'DELETE' });
    } else {
      await requestAdmin(`/guides/${row.id}`, { method: 'DELETE' });
    }
    ElMessage.success('删除成功');
    await Promise.all([loadOfficialPosts(), loadGroups(), loadGuides(), loadOverview()]);
  } catch (error) {
    if (error === 'cancel') return;
    ElMessage.error(error.message || '删除失败');
  }
}

async function saveOfficialGroup() {
  if (!officialGroupEditDrawer.id) return;
  try {
    if (!officialGroupEditFormRef.value) return;
    await officialGroupEditFormRef.value.validate();
    const scheduleError = getGroupScheduleError(
      officialGroupEditForm.date,
      officialGroupEditForm.departureTime,
      officialGroupEditForm.expireAt
    );
    if (scheduleError) {
      throw new Error(scheduleError);
    }
    officialGroupEditLoading.value = true;
    if (!officialGroupEditFiles.value.length) {
      throw new Error('请至少上传一张图片');
    }
    const images = await buildUploadImagesFromFiles(officialGroupEditFiles.value, 'admin/publish/group/');
    await requestAdmin(`/groups/${officialGroupEditDrawer.id}`, {
      method: 'PUT',
      body: {
        destination: officialGroupEditForm.destination,
        contact: officialGroupEditForm.contact,
        date: officialGroupEditForm.date,
        departureTime: officialGroupEditForm.departureTime,
        expireAt: officialGroupEditForm.expireAt,
        maxPeople: officialGroupEditForm.maxPeople,
        plan: officialGroupEditForm.plan,
        images
      }
    });
    ElMessage.success('官方拼团已更新');
    officialGroupEditDrawer.visible = false;
    await Promise.all([loadGroups(), loadOfficialPosts()]);
  } catch (error) {
    ElMessage.error(error.message || '保存失败');
  } finally {
    officialGroupEditLoading.value = false;
  }
}

async function saveOfficialGuide() {
  if (!officialGuideEditDrawer.id) return;
  try {
    if (!officialGuideEditFormRef.value) return;
    await officialGuideEditFormRef.value.validate();
    officialGuideEditLoading.value = true;
    if (!officialGuideEditFiles.value.length) {
      throw new Error('请至少上传一张图片');
    }
    const images = await buildUploadImagesFromFiles(officialGuideEditFiles.value, 'admin/publish/guide/');
    await requestAdmin(`/guides/${officialGuideEditDrawer.id}`, {
      method: 'PUT',
      body: {
        title: officialGuideEditForm.title,
        destination: officialGuideEditForm.destination,
        route: officialGuideEditForm.route,
        summary: officialGuideEditForm.summary,
        images
      }
    });
    ElMessage.success('官方攻略已更新');
    officialGuideEditDrawer.visible = false;
    await Promise.all([loadGuides(), loadOfficialPosts()]);
  } catch (error) {
    ElMessage.error(error.message || '保存失败');
  } finally {
    officialGuideEditLoading.value = false;
  }
}

async function uploadOfficialGroupImageToCache(option) {
  try {
    const file = createLocalUploadFile(option.file);
    officialGroupEditFiles.value.push(file);
    option.onSuccess(file);
  } catch (error) {
    option.onError(error);
    ElMessage.error(error.message || '上传失败');
  }
}

async function uploadOfficialGuideImageToCache(option) {
  try {
    const file = createLocalUploadFile(option.file);
    officialGuideEditFiles.value.push(file);
    option.onSuccess(file);
  } catch (error) {
    option.onError(error);
    ElMessage.error(error.message || '上传失败');
  }
}

async function onOfficialGroupUploadRemove(file) {
  removeLocalUpload(officialGroupEditFiles, file);
}

async function onOfficialGuideUploadRemove(file) {
  removeLocalUpload(officialGuideEditFiles, file);
}

function resetOfficialGroupEditState() {
  officialGroupEditDrawer.id = '';
  officialGroupDestinationValue.value = [];
  officialGroupEditForm.destination = '';
  officialGroupEditForm.contact = '';
  officialGroupEditForm.date = '';
  officialGroupEditForm.departureTime = '';
  officialGroupEditForm.expireAt = '';
  officialGroupEditForm.maxPeople = 4;
  officialGroupEditForm.plan = '';
  clearLocalUploadList(officialGroupEditFiles);
}

function resetOfficialGuideEditState() {
  officialGuideEditDrawer.id = '';
  officialGuideDestinationValue.value = [];
  officialGuideEditForm.title = '';
  officialGuideEditForm.destination = '';
  officialGuideEditForm.route = '';
  officialGuideEditForm.summary = '';
  clearLocalUploadList(officialGuideEditFiles);
}

if (adminToken.value) {
  loadOverview().catch((error) => ElMessage.error(error.message || '统计加载失败'));
  loadActiveTabData();
  loadOfficialPosts().catch((error) => ElMessage.error(error.message || '初始化失败'));
  loadAds().catch((error) => ElMessage.error(error.message || '初始化失败'));
}

setupDestinationOptions();
</script>

<style scoped>
:deep(.el-table__body-wrapper),
:deep(.el-scrollbar__wrap) {
  scrollbar-width: thin;
  scrollbar-color: #94a3b8 #e2e8f0;
}

:deep(.el-table__body-wrapper::-webkit-scrollbar),
:deep(.el-scrollbar__wrap::-webkit-scrollbar) {
  width: 8px;
  height: 8px;
}

:deep(.el-table__body-wrapper::-webkit-scrollbar-thumb),
:deep(.el-scrollbar__wrap::-webkit-scrollbar-thumb) {
  background: #94a3b8;
  border-radius: 999px;
}

:deep(.el-table__body-wrapper::-webkit-scrollbar-track),
:deep(.el-scrollbar__wrap::-webkit-scrollbar-track) {
  background: #e2e8f0;
}

.drawer-edit-form {
  margin-top: 16px;
}

.user-detail-header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 20px;
}

.user-detail-header__meta {
  min-width: 0;
}

.user-detail-header__name {
  font-size: 20px;
  font-weight: 600;
  color: #0f172a;
}

.user-detail-header__sub {
  margin-top: 6px;
  color: #64748b;
  word-break: break-all;
}

.drawer-actions {
  position: sticky;
  left: 0;
  bottom: 0;
  z-index: 3;
  display: flex;
  gap: 10px;
  padding: 12px 0;
  justify-content: flex-start;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.12), #ffffff 36%);
}

.upload-cache-list {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.upload-cache-item {
  width: 120px;
  padding: 8px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #f8fafc;
  text-align: center;
}

.upload-cache-image {
  width: 100px;
  height: 100px;
  border-radius: 6px;
}

.upload-cache-name {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.4;
  color: #475569;
  word-break: break-all;
}

.ad-cover {
  width: 64px;
  height: 64px;
  border-radius: 8px;
}

.upload-preview-image {
  width: 100%;
  display: block;
  border-radius: 10px;
}

.drawer-carousel {
  margin-top: 8px;
}

.drawer-member-wrap {
  margin-top: 14px;
}

.drawer-member-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.drawer-member-title {
  font-size: 14px;
  font-weight: 600;
  color: #0f172a;
}

.drawer-member-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.drawer-member-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
}

.drawer-member-main {
  min-width: 0;
  flex: 1;
}

.drawer-member-name {
  font-size: 13px;
  color: #0f172a;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.drawer-member-meta {
  margin-top: 2px;
  font-size: 12px;
  color: #64748b;
}

.official-kick-list {
  margin-top: 12px;
  max-height: 320px;
  overflow: auto;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 8px 10px;
}

.official-kick-item {
  width: 100%;
  margin: 0;
  padding: 8px 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.official-kick-item :deep(.el-checkbox__input) {
  align-self: center;
}

.official-kick-item :deep(.el-checkbox__label) {
  display: inline-flex;
  align-items: center;
  line-height: 1;
}

.official-kick-name {
  margin-top: 0;
  margin-left: 8px;
  font-size: 14px;
  color: #0f172a;
}

.drawer-carousel-image {
  width: 100%;
  height: 100%;
}

.destination-fallback-tip {
  margin-top: 6px;
  font-size: 12px;
  color: #64748b;
}

.school-json {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-all;
  color: #334155;
  font-size: 12px;
  line-height: 1.6;
}
</style>
