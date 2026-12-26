// Texts to practice on while building, in the dev panel. Development only.
// The emails are made up.

export interface Prefill {
  name: string
  text: string
}

export const PREFILLS: { group: string; items: Prefill[] }[] = [
  {
    group: 'Email replies',
    items: [
      {
        name: "Moving a meeting",
        text: "Hi Priya,\n\nThanks for sending this over. I can't make Thursday at 2 anymore because something came up on my end. Would Friday morning work instead? I'm free any time before 11.\n\nThanks,\nWill",
      },
      {
        name: "Feedback on a draft",
        text: "Hi Marcus,\n\nThanks for sharing the draft. I read through it last night and I think it's in really good shape overall. The one thing I would maybe change is the opening, since it takes a little while to get to the main point. I left a few smaller comments in the doc.\n\nHappy to talk it through if that's helpful.\n\nBest,\nWill",
      },
      {
        name: "Saying no",
        text: "Hi Elena,\n\nThank you for thinking of me for the panel. It sounds like a great event, but I'm going to have to pass this time because I have too much going on this month. I'd be glad to help with the next one if you're still looking for people.\n\nAll the best,\nWill",
      },
      {
        name: "Late reply",
        text: "Hi Tom,\n\nSorry for the slow reply, this got buried in my inbox. Yes, the invoice looks right to me and you can go ahead and send it. Could you also copy Dana so that she has it for her records?\n\nThanks again,\nWill",
      },
    ],
  },
  {
    group: 'Famous passages',
    items: [
      {
        name: "A Tale of Two Cities",
        text: "It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief, it was the epoch of incredulity, it was the season of Light, it was the season of Darkness, it was the spring of hope, it was the winter of despair, we had everything before us, we had nothing before us, we were all going direct to Heaven, we were all going direct the other way.",
      },
      {
        name: "Moby-Dick",
        text: "Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation.",
      },
      {
        name: "Walden",
        text: "I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived. I did not wish to live what was not life, living is so dear; nor did I wish to practise resignation, unless it was quite necessary.",
      },
      {
        name: "Gettysburg Address",
        text: "Four score and seven years ago our fathers brought forth on this continent, a new nation, conceived in Liberty, and dedicated to the proposition that all men are created equal. Now we are engaged in a great civil war, testing whether that nation, or any nation so conceived and so dedicated, can long endure. We are met on a great battle-field of that war.",
      },
    ],
  },
]
