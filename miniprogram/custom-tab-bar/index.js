Component({
  data: {
    selected: 0,
    hidden: false,
    list: [
      { pagePath: '/pages/leaderboard/leaderboard', key: 'rank', text: '积分榜' },
      { pagePath: '/pages/checkin/checkin', key: 'live', text: '开钓中' },
      { pagePath: '/pages/calendar/calendar', key: 'cal', text: '日历' },
      { pagePath: '/pages/profile/profile', key: 'lib', text: '档案' },
      { pagePath: '/pages/mine/mine', key: 'me', text: '我的' }
    ]
  },
  methods: {
    switchTab(e) {
      const idx = Number(e.currentTarget.dataset.index);
      const item = this.data.list[idx];
      if (!item || idx === this.data.selected) return;
      wx.switchTab({ url: item.pagePath });
    }
  }
});
